import { cloneBuffer, cloneProject, cloneSprite } from "./clone.js";
import { assertReferenceHash } from "./reference.js";
import {
  type Cel,
  type CelLink,
  celSchema,
  dimensionSchema,
  type Frame,
  frameSchema,
  type IndexedBuffer,
  indexedBufferSchema,
  type Layer,
  layerSchema,
  type Palette,
  type Project,
  paletteSchema,
  type RgbaBuffer,
  rgbaBufferSchema,
  SCHEMA_VERSION,
  type Sprite,
  type Tag,
  tagSchema,
} from "./schemas.js";

let sequence = 0;

export function generateId(): string {
  sequence = (sequence + 1) % Number.MAX_SAFE_INTEGER;
  return `pf_${Date.now().toString(36)}_${sequence.toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
}

export function createRgbaBuffer(
  width: number,
  height: number,
  data?: Uint8ClampedArray,
): RgbaBuffer {
  dimensionSchema.parse(width);
  dimensionSchema.parse(height);
  const buffer = rgbaBufferSchema.parse({
    colorMode: "rgba",
    width,
    height,
    data: data === undefined ? new Uint8ClampedArray(width * height * 4) : data,
  });
  return { ...buffer, data: new Uint8ClampedArray(buffer.data) };
}

export function createIndexedBuffer(
  width: number,
  height: number,
  data?: Uint8Array,
): IndexedBuffer {
  dimensionSchema.parse(width);
  dimensionSchema.parse(height);
  const buffer = indexedBufferSchema.parse({
    colorMode: "indexed",
    width,
    height,
    data: data === undefined ? new Uint8Array(width * height) : data,
  });
  return { ...buffer, data: new Uint8Array(buffer.data) };
}

export function createLayer(options: Partial<Layer> = {}): Layer {
  return layerSchema.parse({
    id: generateId(),
    name: "Layer",
    type: "image",
    visible: true,
    locked: false,
    opacity: 255,
    blendMode: "normal",
    ...options,
  });
}

export function createFrame(options: Partial<Frame> = {}): Frame {
  return frameSchema.parse({ index: 0, durationMs: 100, ...options });
}

export function createTag(options: Pick<Tag, "name" | "from" | "to"> & Partial<Tag>): Tag {
  return tagSchema.parse({ direction: "forward", repeat: 0, ...options });
}

export function createPalette(options: Partial<Palette> = {}): Palette {
  return paletteSchema.parse({
    id: generateId(),
    name: "Palette",
    colors: [{ r: 0, g: 0, b: 0, a: 0 }],
    ...options,
  });
}

type CelOptions = Pick<Cel, "layerId" | "frameIndex" | "buffer"> & Partial<Pick<Cel, "x" | "y">>;

export function createCel(options: CelOptions): Cel {
  return celSchema.parse({ x: 0, y: 0, ...options, buffer: cloneBuffer(options.buffer) });
}

export function createLinkedCel(
  source: Cel,
  options: CelLink & Partial<Pick<Cel, "x" | "y">>,
): Cel {
  celSchema.parse(source);
  const cel = celSchema.parse({
    x: source.x,
    y: source.y,
    ...options,
    buffer: source.buffer,
    linkedTo: { layerId: source.layerId, frameIndex: source.frameIndex },
  });
  cel.buffer = source.buffer;
  return cel;
}

type SpriteOptions = Pick<Sprite, "width" | "height" | "paletteId"> &
  Partial<Omit<Sprite, "width" | "height" | "paletteId">>;

export function createSprite(options: SpriteOptions): Sprite {
  return cloneSprite({
    id: generateId(),
    name: "Sprite",
    colorMode: "rgba",
    pixelAspect: { x: 1, y: 1 },
    gridSettings: { w: 1, h: 1, offsetX: 0, offsetY: 0 },
    layers: [createLayer()],
    frames: [createFrame()],
    tags: [],
    cels: [],
    ...options,
  });
}

export function createProject(options: Partial<Project> = {}): Project {
  const createdAt = options.createdAt === undefined ? new Date().toISOString() : options.createdAt;
  const updatedAt = options.updatedAt === undefined ? createdAt : options.updatedAt;
  const project = cloneProject({
    schemaVersion: SCHEMA_VERSION,
    id: generateId(),
    name: "Untitled Project",
    sprites: [],
    palettes: [],
    ...options,
    createdAt,
    updatedAt,
  });
  for (const [id, asset] of Object.entries(project.assets ?? {}))
    assertReferenceHash(id, asset.bytes);
  return project;
}
