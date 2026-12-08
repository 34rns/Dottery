import { createLayer, createProject } from "../model/factories.js";
import {
  type BlendMode,
  type Cel,
  dimensionSchema,
  type Frame,
  type Layer,
  type PaletteColor,
  type Project,
  type RgbaBuffer,
  type Tag,
} from "../model/schemas.js";
import { inflateZlibExact } from "./codec-private.js";

export const MAX_ASEPRITE_BYTES = 128 * 1024 * 1024;
const MAX_CEL_BYTES = 64 * 1024 * 1024;
const transparent = { r: 0, g: 0, b: 0, a: 0 };
const blends: Partial<Record<number, BlendMode>> = {
  0: "normal",
  1: "multiply",
  2: "screen",
  3: "overlay",
  16: "add",
  17: "subtract",
};

class Reader {
  private offset = 0;
  private readonly view: DataView;

  constructor(private readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.length - this.offset;
  }

  private advance(size: number): number {
    const offset = this.offset;
    if (size < 0 || size > this.remaining)
      throw new Error("Truncated Aseprite data or invalid length");
    this.offset += size;
    return offset;
  }

  take(size: number): Uint8Array {
    const start = this.advance(size);
    return this.bytes.subarray(start, start + size);
  }

  u8(): number {
    return this.view.getUint8(this.advance(1));
  }
  u16(): number {
    return this.view.getUint16(this.advance(2), true);
  }
  i16(): number {
    return this.view.getInt16(this.advance(2), true);
  }
  u32(): number {
    return this.view.getUint32(this.advance(4), true);
  }

  name(fallback: string): string {
    const size = this.u16();
    if (size > 4 * 256) throw new Error("Aseprite name exceeds 256 characters");
    // Percent decoding validates UTF-8 without depending on Node or DOM codecs.
    const name = decodeURIComponent(
      Array.from(this.take(size), (byte) => `%${byte.toString(16).padStart(2, "0")}`).join(""),
    );
    return name.trim() ? name : fallback;
  }

  finish(): void {
    if (this.remaining) throw new Error("Unexpected trailing Aseprite data");
  }
}

type SourceLayer = { layer: Layer; background: boolean };
type Bitmap = { width: number; height: number; data: Uint8Array };
type RawCel = {
  layer: number;
  frameIndex: number;
  x: number;
  y: number;
  opacity: number;
  source: Bitmap | number;
};
type SourcePalette = (PaletteColor | undefined)[];
type FramePalette = { firstFrame: number; colors: SourcePalette };

function readLayer(
  chunk: Reader,
  layers: SourceLayer[],
  ancestors: Layer[],
  flags: number,
): SourceLayer {
  const layerFlags = chunk.u16();
  const kind = chunk.u16();
  if (kind > 1) throw new Error("Aseprite tilemap or unknown layer type is unsupported");
  if (layerFlags & 64) throw new Error("Aseprite reference layers are unsupported");
  const level = chunk.u16();
  const group = kind === 1;
  const parent = ancestors[level - 1];
  if (level > 128 || (level && parent?.type !== "group"))
    throw new Error("Invalid Aseprite layer hierarchy");
  chunk.take(4);
  const mode = chunk.u16();
  const opacity = chunk.u8();
  const blendMode = group && !(flags & 2) ? "normal" : blends[mode];
  if (!blendMode) throw new Error(`Unsupported Aseprite blend mode ${mode}`);
  chunk.take(3);
  const layer = createLayer({
    id: `ase-layer-${layers.length}`,
    name: chunk.name(`Layer ${layers.length + 1}`),
    type: group ? "group" : "image",
    visible: Boolean(layerFlags & 1),
    locked: !(layerFlags & 2),
    opacity: flags & 1 && (!group || flags & 2) ? opacity : 255,
    blendMode,
    ...(parent ? { parentId: parent.id } : {}),
  });
  if (flags & 4) chunk.take(16);
  chunk.finish();
  ancestors.length = level;
  ancestors.push(layer);
  return { layer, background: Boolean(layerFlags & 8) };
}

function readPalette(chunk: Reader, type: number, colors: SourcePalette): void {
  if (type === 0x2019) {
    const count = chunk.u32();
    const start = chunk.u32();
    const end = chunk.u32();
    if (count < 1 || count > 256 || start > end || end >= count)
      throw new Error("Invalid Aseprite palette range (maximum 256 colors)");
    colors.length = count;
    chunk.take(8);
    for (let i = start; i <= end; i++) {
      const named = chunk.u16() & 1;
      colors[i] = {
        r: chunk.u8(),
        g: chunk.u8(),
        b: chunk.u8(),
        a: chunk.u8(),
        ...(named ? { name: chunk.name(`Color ${i}`) } : {}),
      };
    }
  } else {
    const packets = chunk.u16();
    const channel = () => {
      const value = chunk.u8();
      if (type === 4) return value;
      if (value > 63) throw new Error("Invalid six-bit Aseprite palette value");
      return Math.round((value * 255) / 63);
    };
    let i = 0;
    for (let packet = 0; packet < packets; packet++) {
      i += chunk.u8();
      const count = chunk.u8() || 256;
      if (i + count > 256) throw new Error("Aseprite palette exceeds 256 colors");
      for (let n = 0; n < count; n++)
        colors[i++] = { r: channel(), g: channel(), b: channel(), a: 255 };
    }
  }
  chunk.finish();
}

function readTags(chunk: Reader, tags: Tag[]): void {
  const count = chunk.u16();
  if (count + tags.length > 4096) throw new Error("Too many Aseprite tags");
  chunk.take(8);
  for (let i = 0; i < count; i++) {
    const from = chunk.u16();
    const to = chunk.u16();
    const direction = (["forward", "reverse", "pingpong"] as const)[chunk.u8()];
    if (!direction)
      throw new Error("Aseprite reverse ping-pong or unknown tag direction is unsupported");
    const repeat = chunk.u16();
    chunk.take(10);
    tags.push({ name: chunk.name(`Tag ${tags.length + 1}`), from, to, direction, repeat });
  }
  chunk.finish();
}

function readCel(
  chunk: Reader,
  frameIndex: number,
  channels: number,
  reserve: (bytes: number) => void,
): RawCel {
  const layer = chunk.u16();
  const x = chunk.i16();
  const y = chunk.i16();
  const opacity = chunk.u8();
  const kind = chunk.u16();
  if (chunk.i16() !== 0) throw new Error("Aseprite cel z-index overrides are unsupported");
  chunk.take(5);
  if (kind === 1) return { layer, frameIndex, x, y, opacity, source: chunk.u16() };
  if (kind !== 0 && kind !== 2)
    throw new Error("Aseprite tilemap or unknown cel type is unsupported");
  const width = dimensionSchema.parse(chunk.u16());
  const height = dimensionSchema.parse(chunk.u16());
  const size = width * height * channels;
  reserve(size);
  const data = chunk.take(kind === 0 ? size : chunk.remaining);
  return {
    layer,
    frameIndex,
    x,
    y,
    opacity,
    source: { width, height, data: kind === 0 ? data : inflateZlibExact(data, size) },
  };
}

function pixels(
  bitmap: Bitmap,
  channels: number,
  colors: SourcePalette,
  transparentIndex: number,
  opacity: number,
): RgbaBuffer {
  const data = new Uint8ClampedArray(bitmap.width * bitmap.height * 4);
  for (let i = 0, j = 0; i < data.length; i += 4, j += channels) {
    const value = bitmap.data[j] as number;
    if (channels === 4) {
      data[i] = value;
      data[i + 1] = bitmap.data[j + 1] as number;
      data[i + 2] = bitmap.data[j + 2] as number;
      data[i + 3] = bitmap.data[j + 3] as number;
    } else if (channels === 2) {
      data.fill(value, i, i + 3);
      data[i + 3] = bitmap.data[j + 1] as number;
    } else {
      const color = colors[value] ?? (value === transparentIndex ? transparent : undefined);
      if (!color) throw new Error("Aseprite pixel references a missing palette entry");
      data[i] = color.r;
      data[i + 1] = color.g;
      data[i + 2] = color.b;
      data[i + 3] = value === transparentIndex ? 0 : color.a;
    }
    data[i + 3] = Math.round(((data[i + 3] as number) * opacity) / 255);
  }
  return { colorMode: "rgba", width: bitmap.width, height: bitmap.height, data };
}

const celAddress = (layer: number, frame: number) => `${layer}:${frame}`;

function materialize(
  records: Map<string, RawCel>,
  layers: SourceLayer[],
  palettes: FramePalette[],
  channels: number,
  transparentIndex: number,
): Cel[] {
  const sources = new Map<RawCel, Bitmap>();
  const owners = new Map<Bitmap, Map<string, Cel>>();
  let bytes = 0;
  return [...records.values()].map((record) => {
    const layer = layers[record.layer];
    if (layer?.layer.type !== "image")
      throw new Error("Aseprite cel refers to a missing image layer");
    const chain = new Set<RawCel>();
    let source: RawCel | undefined = record;
    let bitmap: Bitmap | undefined;
    while (source) {
      bitmap = sources.get(source);
      if (bitmap) break;
      if (chain.has(source)) throw new Error("Cyclic Aseprite linked cels");
      chain.add(source);
      if (typeof source.source !== "number") {
        bitmap = source.source;
        break;
      }
      source = records.get(celAddress(record.layer, source.source));
    }
    if (!bitmap) throw new Error("Aseprite linked cel source does not exist");
    for (const link of chain) sources.set(link, bitmap);
    const palette = palettes[record.frameIndex] as FramePalette;
    const variant = `${record.opacity}:${channels === 1 ? palette.firstFrame : 0}`;
    const variants = owners.get(bitmap) ?? new Map<string, Cel>();
    const owner = variants.get(variant);
    const position = {
      layerId: layer.layer.id,
      frameIndex: record.frameIndex,
      x: record.x,
      y: record.y,
    };
    if (owner)
      return {
        ...position,
        buffer: owner.buffer,
        linkedTo: { layerId: owner.layerId, frameIndex: owner.frameIndex },
      };
    bytes += bitmap.width * bitmap.height * 4;
    if (bytes > MAX_CEL_BYTES) throw new Error("Decoded Aseprite RGBA cels exceed 64 MiB");
    const cel = {
      ...position,
      buffer: pixels(
        bitmap,
        channels,
        palette.colors,
        layer.background ? -1 : transparentIndex,
        record.opacity,
      ),
    };
    variants.set(variant, cel);
    owners.set(bitmap, variants);
    return cel;
  });
}

/** Read into a new owned RGBA project; never modifies the source or an existing document. */
export function decodeAseprite(bytes: Uint8Array, name = "Imported sprite"): Project {
  if (
    !(bytes instanceof Uint8Array) ||
    !(bytes.buffer instanceof ArrayBuffer) ||
    bytes.length > MAX_ASEPRITE_BYTES
  )
    throw new Error("Expected an Aseprite file up to 128 MiB");
  const file = new Reader(bytes);
  const header = new Reader(file.take(128));
  if (header.u32() !== bytes.length || header.u16() !== 0xa5e0)
    throw new Error("Invalid Aseprite file size or signature");
  const count = header.u16();
  if (!count || count > 4096) throw new Error("Expected 1..4096 Aseprite frames");
  const width = dimensionSchema.parse(header.u16());
  const height = dimensionSchema.parse(header.u16());
  const depth = header.u16();
  if (depth !== 8 && depth !== 16 && depth !== 32)
    throw new Error("Unsupported Aseprite color depth");
  const channels = depth / 8;
  const flags = header.u32();
  const speed = header.u16() || 100;
  header.take(8);
  const transparentIndex = header.u8();
  header.take(3);
  const colorCount = header.u16() || 256;
  if (colorCount > 256) throw new Error("Aseprite palette exceeds 256 colors");
  const pixelWidth = header.u8();
  const pixelHeight = header.u8();
  const offsetX = header.i16();
  const offsetY = header.i16();
  const w = header.u16() || 1;
  const h = header.u16() || 1;
  const layers: SourceLayer[] = [];
  const ancestors: Layer[] = [];
  const frames: Frame[] = [];
  const tags: Tag[] = [];
  const records = new Map<string, RawCel>();
  const palettes: FramePalette[] = [];
  let palette: FramePalette = { firstFrame: 0, colors: Array(depth === 8 ? colorCount : 0) };
  let chunksRead = 0;
  let rawBytes = 0;
  const reserve = (bytes: number) => {
    rawBytes += bytes;
    if (rawBytes > MAX_CEL_BYTES) throw new Error("Decoded Aseprite cels exceed 64 MiB");
  };
  for (let index = 0; index < count; index++) {
    const frame = new Reader(file.take(file.u32() - 4));
    if (frame.u16() !== 0xf1fa) throw new Error("Invalid Aseprite frame signature");
    const oldCount = frame.u16();
    frames.push({ index, durationMs: frame.u16() || speed });
    frame.take(2);
    const chunks = frame.u32() || oldCount;
    chunksRead += chunks;
    if (chunksRead > 65536 || chunks * 6 > frame.remaining)
      throw new Error("Invalid Aseprite chunk count");
    const paletteChunks: { type: number; chunk: Reader }[] = [];
    for (let n = 0; n < chunks; n++) {
      const chunk = new Reader(frame.take(frame.u32() - 4));
      const type = chunk.u16();
      if (type === 0x2004) {
        if (index !== 0 || layers.length >= 4096)
          throw new Error("Aseprite layers must be defined in the first frame (maximum 4096)");
        layers.push(readLayer(chunk, layers, ancestors, flags));
      } else if (type === 0x2005) {
        if (records.size >= 4096) throw new Error("Aseprite file exceeds 4096 cels");
        const record = readCel(chunk, index, channels, reserve);
        const address = celAddress(record.layer, index);
        if (records.has(address)) throw new Error("Duplicate Aseprite cel");
        records.set(address, record);
        chunk.finish();
      } else if (type === 0x2019 || type === 4 || type === 0x11) {
        paletteChunks.push({ type, chunk });
      } else if (type === 0x2018) readTags(chunk, tags);
      else if (type === 0x2006 && chunk.u32() & 1)
        throw new Error("Aseprite fractional or scaled cel bounds are unsupported");
    }
    frame.finish();
    if (paletteChunks.length) {
      palette = { firstFrame: index, colors: [...palette.colors] };
      const modern = paletteChunks.some(({ type }) => type === 0x2019);
      for (const { type, chunk } of paletteChunks)
        if (!modern || type === 0x2019) readPalette(chunk, type, palette.colors);
    }
    palettes.push(palette);
  }
  file.finish();
  const paletteId = "ase-palette";
  const { colors } = palette;
  const cels = materialize(records, layers, palettes, channels, transparentIndex);
  return createProject({
    name,
    palettes: [
      {
        id: paletteId,
        name: "Aseprite palette",
        colors: Array.from(colors.length ? colors : [transparent], (color) => color ?? transparent),
      },
    ],
    sprites: [
      {
        id: "ase-sprite",
        name,
        width,
        height,
        colorMode: "rgba",
        paletteId,
        frames,
        tags,
        cels,
        layers: layers.length
          ? layers.map(({ layer }) => layer)
          : [createLayer({ id: "ase-layer-0" })],
        pixelAspect: pixelWidth && pixelHeight ? { x: pixelWidth, y: pixelHeight } : { x: 1, y: 1 },
        gridSettings: { w, h, offsetX, offsetY },
      },
    ],
  });
}
