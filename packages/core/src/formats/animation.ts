import type { Project } from "../model/schemas.js";
import { apngDelayCount, apngDelays, GIFEncoder, gifPixels } from "./animation-private.js";
import { type ExportFrame, type ExportOptions, renderFrames } from "./export.js";
import { encodePng } from "./png.js";
import { concatBytes, pngChunk, readPngChunks } from "./png-container.js";

export type AnimationOptions = ExportOptions & {
  repeat?: number;
  alphaThreshold?: number;
  maxColors?: number;
};

const MAX_OUTPUT = 128 * 1024 * 1024;
const MAX_PIXELS = 16777216;
const EXPORT_KEYS = ["scale", "frames", "layerIds", "tag", "trim", "padding", "extrusion"] as const;

function integer(value: number, min: number, max: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error(`Invalid animation ${name}`);
}

function prepare(
  project: Project,
  spriteId: string,
  options: AnimationOptions | undefined,
  format: "gif" | "apng",
) {
  const opts = options === undefined ? {} : options;
  if (!opts || Object.getPrototypeOf(opts) !== Object.prototype)
    throw new Error("Expected plain animation options");
  const allowed = new Set<string>([...EXPORT_KEYS, "repeat", "alphaThreshold", "maxColors"]);
  for (const key of Reflect.ownKeys(opts))
    if (typeof key !== "string" || !allowed.has(key)) throw new Error("Unknown animation option");
  const alphaThreshold = opts.alphaThreshold === undefined ? 127 : opts.alphaThreshold;
  const maxColors = opts.maxColors === undefined ? 256 : opts.maxColors;
  integer(alphaThreshold, 0, 255, "alphaThreshold");
  integer(maxColors, 1, 256, "maxColors");
  const exportOptions: ExportOptions = {};
  for (const key of EXPORT_KEYS)
    if (Object.hasOwn(opts, key)) Object.assign(exportOptions, { [key]: opts[key] });
  const sprite = project.sprites.find((item) => item.id === spriteId);
  const tag =
    opts.tag === undefined ? undefined : sprite?.tags.find((item) => item.name === opts.tag);
  const repeat = opts.repeat === undefined ? (tag?.repeat ?? 0) : opts.repeat;
  integer(repeat, 0, format === "gif" ? 65536 : 0xffffffff, "repeat");
  let count = sprite?.frames.length ?? 0;
  if (Array.isArray(opts.frames)) count = opts.frames.length;
  else if (tag)
    count =
      tag.direction === "pingpong" ? Math.max(1, 2 * (tag.to - tag.from)) : tag.to - tag.from + 1;
  if (count > 4096) throw new Error("Animation frame count exceeds 4096");
  const frames = renderFrames(project, spriteId, exportOptions);
  if (!frames.length || frames.length > 4096)
    throw new Error("Animation frame count must be 1..4096");
  const first = frames[0] as ExportFrame;
  for (const frame of frames) {
    integer(frame.durationMs, 1, Number.MAX_SAFE_INTEGER, "durationMs");
    if (frame.image.width !== first.image.width || frame.image.height !== first.image.height)
      throw new Error("Animation frames require equal dimensions");
  }
  return { frames, repeat, alphaThreshold, maxColors };
}

type AnimationFrame = Pick<ExportFrame, "durationMs" | "image">;

function preflight(
  frames: readonly AnimationFrame[],
  counts: number[],
  format: "gif" | "apng",
  gifPrimer = false,
): void {
  let count = gifPrimer ? 1 : 0;
  let pixels = gifPrimer ? 1 : 0;
  let bound = 128 + (gifPrimer ? 2051 : 0);
  for (let i = 0; i < frames.length; i++) {
    const n = counts[i] as number;
    count += n;
    const { width, height } = (frames[i] as AnimationFrame).image;
    const size = width * height;
    pixels += size * n;
    // Conservative LZW/zlib plus full frame/chunk overhead, checked before codec allocations.
    bound += ((format === "gif" ? 3 : 6) * size + 2048) * n;
    if (
      !Number.isSafeInteger(count) ||
      count > 4096 ||
      !Number.isSafeInteger(pixels) ||
      pixels > MAX_PIXELS ||
      bound > MAX_OUTPUT
    )
      throw new Error("Animation exceeds split frame, pixel work or output byte bounds");
  }
}

/** GIF delays round half upward to centiseconds, with a one-centisecond minimum. */
export function exportGif(
  project: Project,
  spriteId: string,
  options?: AnimationOptions,
): Uint8Array {
  const { frames, repeat, alphaThreshold, maxColors } = prepare(project, spriteId, options, "gif");
  return encodeGifFrames(frames, repeat, alphaThreshold, maxColors);
}

/** Internal encoder for prepared, equally sized RGBA frames. */
export function encodeGifFrames(
  frames: readonly AnimationFrame[],
  repeat = 0,
  alphaThreshold = 127,
  maxColors = 256,
): Uint8Array {
  const delays = frames.map((frame) =>
    Math.max(1, Math.floor(frame.durationMs / 10) + (frame.durationMs % 10 >= 5 ? 1 : 0)),
  );
  const counts = delays.map((delay) => Math.ceil(delay / 65535));
  preflight(frames, counts, "gif");
  const transparency = frames.map((frame) => {
    for (let i = 3; i < frame.image.data.length; i += 4)
      if ((frame.image.data[i] as number) <= alphaThreshold) return true;
    return false;
  });
  const hasTransparency = transparency.includes(true);
  const first = (frames[0] as AnimationFrame).image;
  const firstOpaque =
    hasTransparency && !transparency[0]
      ? gifPixels(first, alphaThreshold, maxColors, false)
      : undefined;
  // Some decoders cannot restore a transparent canvas from an opaque first frame. Give
  // that frame an unused transparent slot when it fits, or initialize a transparent canvas
  // with a zero-delay, one-pixel block so all its visible colors remain available.
  const reserveBackground = firstOpaque !== undefined && firstOpaque.palette.length < maxColors;
  if (firstOpaque && reserveBackground) {
    firstOpaque.palette.unshift([0, 0, 0]);
    for (let i = 0; i < firstOpaque.indices.length; i++)
      firstOpaque.indices[i] = (firstOpaque.indices[i] as number) + 1;
  }
  const needsPrimer = firstOpaque !== undefined && !reserveBackground;
  if (needsPrimer) preflight(frames, counts, "gif", true);

  const encoder = GIFEncoder();
  const gifRepeat = repeat === 1 ? -1 : repeat === 0 ? 0 : repeat - 1;
  if (needsPrimer)
    encoder.writeFrame(new Uint8Array(1), 1, 1, {
      palette: [[0, 0, 0]],
      transparent: true,
      transparentIndex: 0,
      delay: 0,
      repeat: gifRepeat,
      dispose: 2,
    });
  for (let i = 0; i < frames.length; i++) {
    const { image } = frames[i] as AnimationFrame;
    const transparent = transparency[i] === true || (i === 0 && reserveBackground);
    const { indices, palette } =
      (i === 0 ? firstOpaque : undefined) ??
      gifPixels(image, alphaThreshold, maxColors, transparent);
    for (let remaining = delays[i] as number; remaining > 0; remaining -= 65535) {
      encoder.writeFrame(indices, image.width, image.height, {
        palette,
        transparent,
        transparentIndex: 0,
        delay: Math.min(remaining, 65535) * 10,
        repeat: gifRepeat,
        // A transparent frame clears its full rect. An opaque frame in that sequence restores
        // the canvas that was blank before it, without reserving one of its 256 palette slots.
        dispose: hasTransparency && !transparent ? 3 : 2,
      });
      if (encoder.bytesView().length + 1 > MAX_OUTPUT)
        throw new Error("GIF output exceeds 128 MiB");
    }
  }
  encoder.finish();
  const bytes = encoder.bytes();
  if (needsPrimer) {
    // gifenc derives the logical screen from its first block. The transparent primer itself
    // covers just one pixel, while the screen is the size of the actual animation.
    const screen = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    screen.setUint16(6, first.width, true);
    screen.setUint16(8, first.height, true);
  }
  return bytes;
}

/** RGBA8 full-source frames preserve milliseconds as reduced uint16 rational delays. */
export function exportApng(
  project: Project,
  spriteId: string,
  options?: AnimationOptions,
): Uint8Array {
  const { frames, repeat } = prepare(project, spriteId, options, "apng");
  preflight(
    frames,
    frames.map((frame) => apngDelayCount(frame.durationMs)),
    "apng",
  );
  const delays = frames.map((frame) => apngDelays(frame.durationMs));
  const parts: Uint8Array[] = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])];
  let totalBytes = 8;
  const append = (type: string, data: Uint8Array) => {
    if (totalBytes + data.length + 12 > MAX_OUTPUT) throw new Error("APNG output exceeds 128 MiB");
    const chunk = pngChunk(type, data);
    parts.push(chunk);
    totalBytes += chunk.length;
  };
  let sequence = 0;
  let emitted = 0;
  for (let i = 0; i < frames.length; i++) {
    const { image } = frames[i] as ExportFrame;
    const chunks = readPngChunks(encodePng(image));
    if (i === 0) {
      append("IHDR", (chunks[0] as { data: Uint8Array }).data);
      const control = new Uint8Array(8);
      const view = new DataView(control.buffer);
      view.setUint32(
        0,
        delays.reduce((sum, items) => sum + items.length, 0),
      );
      view.setUint32(4, repeat);
      append("acTL", control);
    }
    const payloads = chunks.filter((chunk) => chunk.type === "IDAT");
    for (const delay of delays[i] as { numerator: number; denominator: number }[]) {
      const control = new Uint8Array(26);
      const view = new DataView(control.buffer);
      view.setUint32(0, sequence++);
      view.setUint32(4, image.width);
      view.setUint32(8, image.height);
      view.setUint16(20, delay.numerator);
      view.setUint16(22, delay.denominator);
      // Zero offsets, dispose-none and source blend overwrite every pixel, including transparent RGB.
      append("fcTL", control);
      for (const payload of payloads) {
        if (emitted === 0) append("IDAT", payload.data);
        else {
          const data = new Uint8Array(payload.data.length + 4);
          new DataView(data.buffer).setUint32(0, sequence++);
          data.set(payload.data, 4);
          append("fdAT", data);
        }
      }
      emitted++;
    }
  }
  append("IEND", new Uint8Array());
  return concatBytes(parts);
}
