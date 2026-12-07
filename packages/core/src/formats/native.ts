import { strFromU8, strToU8, zipSync } from "fflate";
import { z } from "zod";
import {
  type Cel,
  celFields,
  celKey,
  celLinkSchema,
  dimensionSchema,
  type PixelBuffer,
  type Project,
  projectBaseSchema,
  projectSchema,
  spriteBaseSchema,
  tilemapFields,
  validateTilemapLayout,
  validateTilemapTotals,
} from "../model/schemas.js";
import { inflateExact } from "./codec-private.js";
import { decodePng, encodePng } from "./png.js";
import { crc32 } from "./png-container.js";

const MAX_INPUT = 128 * 1024 * 1024;
const MAX_MANIFEST = 4 * 1024 * 1024;
const MAX_PLANES = 64 * 1024 * 1024;
const MAX_CELS = 4096;
const assetSchema = z.strictObject({
  path: z.string().regex(/^cels\/(0|[1-9][0-9]*)\.png$/),
  encoding: z.enum(["rgba", "index-plane"]),
  width: dimensionSchema,
  height: dimensionSchema,
});
const nativeCelSchema = z.strictObject({
  ...celFields,
  linkedTo: celLinkSchema.optional(),
  asset: assetSchema,
});
const nativeTilemapSchema = z
  .strictObject({ ...tilemapFields, tiles: z.array(assetSchema).max(MAX_CELS) })
  .superRefine((map, ctx) => {
    validateTilemapLayout(
      {
        ...map,
        tiles: map.tiles.map((asset) => ({
          ...asset,
          colorMode: asset.encoding === "rgba" ? ("rgba" as const) : ("indexed" as const),
        })),
      },
      ctx,
    );
  });
const manifestSchema = z.strictObject({
  format: z.literal("dottery"),
  version: z.literal(1),
  project: projectBaseSchema
    .extend({
      sprites: z.array(
        spriteBaseSchema.extend({
          cels: z.array(nativeCelSchema).max(MAX_CELS),
          tilemaps: z.array(nativeTilemapSchema).max(MAX_CELS).optional(),
        }),
      ),
    })
    .superRefine((project, ctx) =>
      validateTilemapTotals(
        project.sprites.map((sprite) => ({
          tilemaps: sprite.tilemaps?.map((map) => ({
            ...map,
            tiles: map.tiles.map((asset) => ({
              ...asset,
              colorMode: asset.encoding === "rgba" ? ("rgba" as const) : ("indexed" as const),
            })),
          })),
        })),
        ctx,
      ),
    ),
});

export type NativeLoadOptions = {
  /** One synchronous migration for an older nonnegative version (currently only 0).
   * No historical v0 schema shipped. Return a complete v1 manifest referencing the
   * same bounded ZIP assets; output is size-checked and fully validated again.
   * Future versions never invoke this callback. The callback must be trusted code.
   */
  migrate?: (manifest: unknown, version: number) => unknown;
};

function equal(a: Uint8Array | Uint8ClampedArray, b: Uint8Array | Uint8ClampedArray): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function manifestBytes(value: unknown): Uint8Array {
  const text = JSON.stringify(value);
  if (typeof text !== "string" || text.length > MAX_MANIFEST)
    throw new Error("Native manifest exceeds 4 MiB");
  const bytes = strToU8(text);
  if (bytes.length > MAX_MANIFEST) throw new Error("Native manifest exceeds 4 MiB");
  return bytes;
}

/** v1: project.json contains {format,version,project}; each cel has asset
 * {path,encoding,width,height}, optional linkedTo and its usual position/identity.
 * Optional tilemaps store each tile with the same sequential PNG asset descriptor.
 * Palettes are project metadata. Raw indices occupy opaque grayscale RGBA PNGs.
 */
export function encodeNative(project: Project): Uint8Array {
  const parsed = projectSchema.parse(project);
  let count = 0;
  let planes = 0;
  for (const sprite of parsed.sprites)
    for (const buffer of [
      ...sprite.cels.map((cel) => cel.buffer),
      ...(sprite.tilemaps ?? []).flatMap((map) => map.tiles),
    ]) {
      count++;
      planes += buffer.data.length;
      if (count > MAX_CELS || planes > MAX_PLANES)
        throw new Error("Native cel count or decoded planes exceeds bounds");
    }
  const assets: Record<string, Uint8Array> = {};
  let assetIndex = 0;
  const encodeAsset = (buffer: PixelBuffer): z.infer<typeof assetSchema> => {
    const path = `cels/${assetIndex++}.png`;
    let data: Uint8ClampedArray;
    if (buffer.colorMode === "rgba") data = buffer.data;
    else {
      data = new Uint8ClampedArray(buffer.width * buffer.height * 4);
      for (let index = 0; index < buffer.data.length; index++) {
        const pos = index * 4;
        data[pos] = data[pos + 1] = data[pos + 2] = buffer.data[index] as number;
        data[pos + 3] = 255;
      }
    }
    assets[path] = encodePng({ width: buffer.width, height: buffer.height, data });
    return {
      path,
      encoding: buffer.colorMode === "rgba" ? "rgba" : "index-plane",
      width: buffer.width,
      height: buffer.height,
    };
  };
  const metadata = {
    ...parsed,
    sprites: parsed.sprites.map((sprite) => ({
      ...sprite,
      cels: sprite.cels.map((cel) => {
        return {
          layerId: cel.layerId,
          frameIndex: cel.frameIndex,
          x: cel.x,
          y: cel.y,
          ...(cel.linkedTo ? { linkedTo: cel.linkedTo } : {}),
          asset: encodeAsset(cel.buffer),
        };
      }),
      ...(sprite.tilemaps
        ? {
            tilemaps: sprite.tilemaps.map((map) => ({ ...map, tiles: map.tiles.map(encodeAsset) })),
          }
        : {}),
    })),
  };
  const json = manifestBytes({ format: "dottery", version: 1, project: metadata });
  const files = { "project.json": json, ...assets };
  let total = json.length;
  for (const asset of Object.values(assets)) total += asset.length;
  if (total > MAX_INPUT) throw new Error("Native ZIP contents exceed 128 MiB");
  const result = zipSync(files, { level: 6, mtime: new Date(1980, 0, 1) });
  if (result.length > MAX_INPUT) throw new Error("Native ZIP exceeds 128 MiB");
  return result;
}

type Entry = {
  name: string;
  method: number;
  flags: number;
  crc: number;
  compressed: number;
  size: number;
  offset: number;
  version: number;
  time: number;
  date: number;
  data?: Uint8Array;
};

function readArchive(bytes: Uint8Array): Map<string, Entry> {
  if (
    !(bytes instanceof Uint8Array) ||
    !(bytes.buffer instanceof ArrayBuffer) ||
    bytes.length < 22 ||
    bytes.length > MAX_INPUT
  )
    throw new Error("Native ZIP input exceeds bounds");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  const end = bytes.length - 22;
  if (u32(end) !== 0x06054b50 || u16(end + 4) || u16(end + 6) || u16(end + 20))
    throw new Error("Invalid or truncated native ZIP ending");
  const count = u16(end + 10);
  const start = u32(end + 16);
  if (!count || count > MAX_CELS + 1 || count !== u16(end + 8) || start + u32(end + 12) !== end)
    throw new Error("Invalid native ZIP directory bounds");
  const entries = new Map<string, Entry>();
  let pos = start;
  let total = 0;
  const checkExtra = (offset: number, length: number) => {
    const limit = offset + length;
    while (offset < limit) {
      if (offset + 4 > limit) throw new Error("Invalid ZIP extra field");
      const id = u16(offset);
      const size = u16(offset + 2);
      if (id === 1 || offset + 4 + size > limit)
        throw new Error("ZIP64 or malformed ZIP extra field");
      offset += 4 + size;
    }
  };
  for (let index = 0; index < count; index++) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) throw new Error("Truncated ZIP central header");
    const nameSize = u16(pos + 28);
    const extraSize = u16(pos + 30);
    const commentSize = u16(pos + 32);
    const next = pos + 46 + nameSize + extraSize + commentSize;
    if (next > end) throw new Error("Truncated ZIP central name");
    const name = strFromU8(bytes.subarray(pos + 46, pos + 46 + nameSize));
    if (name !== "project.json" && !/^cels\/(0|[1-9][0-9]*)\.png$/.test(name))
      throw new Error("Unsafe or unexpected native ZIP path");
    if (entries.has(name)) throw new Error("Duplicate native ZIP entry");
    const entry: Entry = {
      name,
      version: u16(pos + 6),
      flags: u16(pos + 8),
      method: u16(pos + 10),
      time: u16(pos + 12),
      date: u16(pos + 14),
      crc: u32(pos + 16),
      compressed: u32(pos + 20),
      size: u32(pos + 24),
      offset: u32(pos + 42),
    };
    const unixType = (u32(pos + 38) >>> 16) & 0xf000;
    if (
      entry.version > 20 ||
      entry.version < 10 ||
      entry.flags & ~0x800 ||
      ![0, 8].includes(entry.method) ||
      u16(pos + 34) ||
      (unixType !== 0 && unixType !== 0x8000) ||
      u32(pos + 38) & 0x10
    )
      throw new Error("Unsupported ZIP version, flags, method or file type");
    if (entry.method === 0 && entry.compressed !== entry.size)
      throw new Error("Stored ZIP compressed and uncompressed size mismatch");
    total += entry.size;
    if (
      entry.compressed > MAX_INPUT ||
      entry.size > (name === "project.json" ? MAX_MANIFEST : MAX_PLANES) ||
      total > MAX_INPUT ||
      entry.offset >= start
    )
      throw new Error("Native ZIP declared size exceeds bounds");
    checkExtra(pos + 46 + nameSize, extraSize);
    entries.set(name, entry);
    pos = next;
  }
  if (pos !== end || !entries.has("project.json"))
    throw new Error("Invalid native ZIP directory size or missing manifest");
  let localEnd = 0;
  for (const entry of [...entries.values()].sort((a, b) => a.offset - b.offset)) {
    const offset = entry.offset;
    if (offset !== localEnd || offset + 30 > start || u32(offset) !== 0x04034b50)
      throw new Error("Overlapping, missing or unexpected ZIP local entry");
    const nameSize = u16(offset + 26);
    const extraSize = u16(offset + 28);
    const dataStart = offset + 30 + nameSize + extraSize;
    localEnd = dataStart + entry.compressed;
    if (
      localEnd > start ||
      u16(offset + 4) !== entry.version ||
      u16(offset + 6) !== entry.flags ||
      u16(offset + 8) !== entry.method ||
      u16(offset + 10) !== entry.time ||
      u16(offset + 12) !== entry.date ||
      u32(offset + 14) !== entry.crc ||
      u32(offset + 18) !== entry.compressed ||
      u32(offset + 22) !== entry.size ||
      !equal(bytes.subarray(offset + 30, offset + 30 + nameSize), strToU8(entry.name))
    )
      throw new Error("ZIP central/local header mismatch");
    checkExtra(offset + 30 + nameSize, extraSize);
    entry.data = bytes.subarray(dataStart, localEnd);
  }
  if (localEnd !== start) throw new Error("Unreferenced bytes in ZIP local data");
  return entries;
}

function extract(entry: Entry): Uint8Array {
  const bytes = entry.data;
  if (!bytes) throw new Error("Missing ZIP local data");
  const data = entry.method === 0 ? new Uint8Array(bytes) : inflateExact(bytes, entry.size);
  if (data.length !== entry.size || crc32(data) !== entry.crc)
    throw new Error("ZIP actual size or CRC mismatch");
  return data;
}

export function decodeNative(bytes: Uint8Array, options?: NativeLoadOptions): Project {
  if (
    options !== undefined &&
    (!options ||
      Object.getPrototypeOf(options) !== Object.prototype ||
      Object.keys(options).some((key) => key !== "migrate") ||
      (options.migrate !== undefined && typeof options.migrate !== "function"))
  )
    throw new Error("Invalid native load options");
  const entries = readArchive(bytes);
  const manifestEntry = entries.get("project.json");
  if (!manifestEntry) throw new Error("Missing native manifest");
  const json = extract(manifestEntry);
  const text = strFromU8(json);
  if (!equal(strToU8(text), json)) throw new Error("Invalid UTF-8 native manifest");
  let value: unknown = JSON.parse(text);
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("format" in value) ||
    value.format !== "dottery" ||
    !("version" in value) ||
    !Number.isSafeInteger(value.version) ||
    (value.version as number) < 0
  )
    throw new Error("Invalid native format/version");
  const version = value.version as number;
  if (version > 1) throw new Error("Unsupported future native version");
  if (version < 1) {
    if (!options?.migrate) throw new Error("Older native version requires an explicit migration");
    value = options.migrate(value, version);
    manifestBytes(value);
  }
  const manifest = manifestSchema.parse(value);
  let count = 0;
  let planes = 0;
  const paths = new Set<string>();
  for (const sprite of manifest.project.sprites)
    for (const asset of [
      ...sprite.cels.map((cel) => cel.asset),
      ...(sprite.tilemaps ?? []).flatMap((map) => map.tiles),
    ]) {
      if (
        asset.path !== `cels/${count}.png` ||
        paths.has(asset.path) ||
        !entries.has(asset.path) ||
        asset.encoding !== (sprite.colorMode === "rgba" ? "rgba" : "index-plane")
      )
        throw new Error("Invalid native asset path, encoding or missing asset");
      paths.add(asset.path);
      count++;
      planes += asset.width * asset.height * (asset.encoding === "rgba" ? 4 : 1);
      if (count > MAX_CELS || planes > MAX_PLANES)
        throw new Error("Native cel count or decoded planes exceeds bounds");
    }
  if (entries.size !== count + 1) throw new Error("Unexpected native ZIP assets");
  const decodeAsset = (asset: z.infer<typeof assetSchema>): PixelBuffer => {
    const entry = entries.get(asset.path);
    if (!entry) throw new Error("Missing native asset");
    const png = extract(entry);
    // Check advertised PNG geometry before the general image codec can allocate its raster.
    const header = new DataView(png.buffer, png.byteOffset, png.byteLength);
    if (
      png.length < 24 ||
      header.getUint32(16) !== asset.width ||
      header.getUint32(20) !== asset.height
    )
      throw new Error("Native PNG dimensions disagree with manifest");
    const image = decodePng(png);
    let buffer: PixelBuffer;
    if (asset.encoding === "rgba")
      buffer = { colorMode: "rgba", width: image.width, height: image.height, data: image.data };
    else {
      const data = new Uint8Array(image.width * image.height);
      for (let index = 0; index < data.length; index++) {
        const pos = index * 4;
        if (
          image.data[pos] !== image.data[pos + 1] ||
          image.data[pos] !== image.data[pos + 2] ||
          image.data[pos + 3] !== 255
        )
          throw new Error("Invalid opaque grayscale index-plane PNG");
        data[index] = image.data[pos] as number;
      }
      buffer = { colorMode: "indexed", width: image.width, height: image.height, data };
    }
    return buffer;
  };
  const sprites = manifest.project.sprites.map((sprite) => {
    const cels = sprite.cels.map((cel): Cel => {
      const { asset, linkedTo, ...fields } = cel;
      return { ...fields, buffer: decodeAsset(asset), ...(linkedTo ? { linkedTo } : {}) };
    });
    const owners = new Map(cels.filter((cel) => !cel.linkedTo).map((cel) => [celKey(cel), cel]));
    for (const cel of cels)
      if (cel.linkedTo) {
        const owner = owners.get(celKey(cel.linkedTo));
        if (
          !owner ||
          owner.buffer.colorMode !== cel.buffer.colorMode ||
          owner.buffer.width !== cel.buffer.width ||
          owner.buffer.height !== cel.buffer.height ||
          !equal(owner.buffer.data, cel.buffer.data)
        )
          throw new Error("Linked native asset does not agree with its owner");
        cel.buffer = owner.buffer;
      }
    return {
      ...sprite,
      cels,
      ...(sprite.tilemaps
        ? {
            tilemaps: sprite.tilemaps.map((map) => ({ ...map, tiles: map.tiles.map(decodeAsset) })),
          }
        : {}),
    };
  });
  return projectSchema.parse({ ...manifest.project, sprites });
}
