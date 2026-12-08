import {
  type PixelBuffer,
  type Project,
  pixelBufferSchema,
  projectSchema,
  type Sprite,
  spriteSchema,
} from "./schemas.js";

export function cloneBuffer(buffer: PixelBuffer): PixelBuffer {
  const parsed = pixelBufferSchema.parse(buffer);
  return parsed.colorMode === "rgba"
    ? { ...parsed, data: new Uint8ClampedArray(parsed.data) }
    : { ...parsed, data: new Uint8Array(parsed.data) };
}

function copySpriteBytes(sprite: Sprite): Sprite {
  for (const map of sprite.tilemaps ?? []) map.tiles = map.tiles.map(cloneBuffer);
  const copies = new Map<PixelBuffer, PixelBuffer>();
  for (const cel of sprite.cels) {
    let buffer = copies.get(cel.buffer);
    if (!buffer) {
      buffer = cloneBuffer(cel.buffer);
      copies.set(cel.buffer, buffer);
    }
    cel.buffer = buffer;
  }
  return sprite;
}

export function cloneSprite(sprite: Sprite): Sprite {
  return copySpriteBytes(spriteSchema.parse(sprite));
}

export function cloneProject(project: Project): Project {
  const copy = projectSchema.parse(project);
  for (const sprite of copy.sprites) copySpriteBytes(sprite);
  for (const asset of Object.values(copy.assets ?? {})) asset.bytes = new Uint8Array(asset.bytes);
  return copy;
}
