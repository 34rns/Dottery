import { z } from "zod";
import type { RefImage } from "../model/reference.js";
import {
  type BlendMode,
  type Cel,
  celKey,
  exceedsRasterLayerLimit,
  idSchema,
  type Layer,
  type Palette,
  paletteSchema,
  type RGBA,
  type RgbaBuffer,
  rgbaSchema,
  type Sprite,
  spriteSchema,
  type Tilemap,
} from "../model/schemas.js";
import { compositeUnchecked } from "../raster/blend.js";
import { integer, roundRatio } from "../raster/internal.js";
import { getLayerVersion } from "./versions.js";

const MAX_BYTES = 64 * 1024 * 1024;
const MAX_VISITS = 16_777_216;
const MAX_LAYERS = 4096;
const MAX_DEPTH = 128;

const onionSchema = z.strictObject({
  previous: z.number().int().min(0).max(32),
  next: z.number().int().min(0).max(32),
  opacity: z.number().int().min(0).max(255),
  previousTint: rgbaSchema,
  nextTint: rgbaSchema,
});
const optionsSchema = z.strictObject({
  palette: paletteSchema.optional(),
  onionSkin: onionSchema.optional(),
});
const rectSchema = z.strictObject({
  x: z.number().int().min(0),
  y: z.number().int().min(0),
  width: z.number().int().min(1).max(2048),
  height: z.number().int().min(1).max(2048),
});
const layerOptionsSchema = z.strictObject({
  palette: paletteSchema.optional(),
  region: rectSchema.optional(),
});

export type CompositeOptions = z.infer<typeof optionsSchema>;
export type CompositeRect = z.infer<typeof rectSchema>;

interface RenderNode {
  layer: Layer;
  cel: Cel | undefined;
  tilemap: Tilemap | undefined;
  children: RenderNode[];
  signature: string;
}

interface FramePlan {
  frameIndex: number;
  roots: RenderNode[];
  signature: string;
}

interface RenderPlan {
  sprite: Sprite;
  rect: CompositeRect;
  palette: Palette | undefined;
  options: CompositeOptions;
  frames: FramePlan[];
  rootsKey: string;
  prefix: string;
}

interface CacheEntry {
  signature: string;
  image: RgbaBuffer;
}

function plainOptions(value: unknown): void {
  if (typeof value !== "object" || value === null) throw new TypeError("Expected plain options");
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError("Expected plain options");
  }
}

function validateSprite(sprite: Sprite): void {
  // Check depth before the model schema's full ancestor traversal, without rendering/allocating pixels.
  if (Array.isArray(sprite?.layers)) {
    if (exceedsRasterLayerLimit(sprite.layers, MAX_LAYERS))
      throw new RangeError("Compositor exceeds 4096 layers");
    const layers = new Map(sprite.layers.map((layer) => [layer?.id, layer]));
    for (const layer of sprite.layers) {
      let current: Layer | undefined = layer;
      let depth = 0;
      const seen = new Set<Layer>();
      while (current) {
        if (seen.has(current)) throw new RangeError("Layer parent cycle");
        seen.add(current);
        if (++depth > MAX_DEPTH) throw new RangeError("Compositor exceeds parent depth 128");
        current = current.parentId === undefined ? undefined : layers.get(current.parentId);
      }
    }
  }
  spriteSchema.parse(sprite);
}

function image(sprite: Pick<Sprite, "width" | "height">): RgbaBuffer {
  return {
    colorMode: "rgba",
    width: sprite.width,
    height: sprite.height,
    data: new Uint8ClampedArray(sprite.width * sprite.height * 4),
  };
}

function read(data: Uint8ClampedArray, offset: number): RGBA {
  return {
    r: data[offset] as number,
    g: data[offset + 1] as number,
    b: data[offset + 2] as number,
    a: data[offset + 3] as number,
  };
}

function write(data: Uint8ClampedArray, offset: number, color: RGBA): void {
  data[offset] = color.r;
  data[offset + 1] = color.g;
  data[offset + 2] = color.b;
  data[offset + 3] = color.a;
}

function blend(
  destination: RgbaBuffer,
  source: RgbaBuffer,
  mode: BlendMode,
  opacity: number,
  tint?: RGBA,
  ghostOpacity = 255,
): void {
  for (let offset = 0; offset < destination.data.length; offset += 4) {
    if (source.data[offset + 3] === 0) continue;
    const color =
      tint === undefined
        ? read(source.data, offset)
        : {
            r: tint.r,
            g: tint.g,
            b: tint.b,
            // One half-up division, not two successive byte quantizations.
            a: roundRatio((source.data[offset + 3] as number) * tint.a * ghostOpacity, 65025),
          };
    write(
      destination.data,
      offset,
      compositeUnchecked(read(destination.data, offset), color, mode, opacity),
    );
  }
}

/** Caches intrinsic images, before the layer's own opacity/blend encounters its sibling backdrop.
 * Retained RGBA bytes are bounded separately from the conservative per-call render scratch guard.
 */
export class Compositor {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly identities = new WeakMap<object, number>();
  private nextIdentity = 0;
  private bytes = 0;
  private hits = 0;
  private misses = 0;

  get cacheBytes(): number {
    return this.bytes;
  }
  /** Lifetime lookup counts, including completed frames and onion output. */
  get cacheHits(): number {
    return this.hits;
  }
  get cacheMisses(): number {
    return this.misses;
  }

  clear(): void {
    this.entries.clear();
    this.bytes = 0;
  }

  composite(sprite: Sprite, frameIndex: number, options?: CompositeOptions): RgbaBuffer {
    const plan = this.prepare(sprite, frameIndex, options);
    return this.render(plan);
  }

  /** Owns exactly width*height RGBA pixels; no full canvas render or crop allocation. */
  compositeRegion(
    sprite: Sprite,
    frameIndex: number,
    rect: CompositeRect,
    options?: CompositeOptions,
  ): RgbaBuffer {
    plainOptions(rect);
    const bounds = rectSchema.parse(rect);
    return this.render(this.prepare(sprite, frameIndex, options, undefined, bounds));
  }

  private identity(value: object): number {
    let identity = this.identities.get(value);
    if (identity === undefined) {
      identity = ++this.nextIdentity;
      this.identities.set(value, identity);
    }
    return identity;
  }

  private cached(key: string, signature: string): RgbaBuffer | undefined {
    const entry = this.entries.get(key);
    if (entry !== undefined && entry.signature === signature) {
      this.hits++;
      this.entries.delete(key);
      this.entries.set(key, entry);
      return entry.image;
    }
    this.misses++;
    if (entry !== undefined) {
      this.entries.delete(key);
      this.bytes -= entry.image.data.byteLength;
    }
    return undefined;
  }

  private retain(key: string, signature: string, result: RgbaBuffer): RgbaBuffer {
    while (this.bytes + result.data.byteLength > MAX_BYTES) {
      const oldest = this.entries.entries().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest[0]);
      this.bytes -= oldest[1].image.data.byteLength;
    }
    this.entries.set(key, { signature, image: result });
    this.bytes += result.data.byteLength;
    return result;
  }

  private prepare(
    sprite: Sprite,
    frameIndex: number,
    supplied: CompositeOptions | undefined,
    layerIds?: readonly string[],
    region?: CompositeRect,
  ): RenderPlan {
    if (supplied !== undefined) plainOptions(supplied);
    if (supplied?.onionSkin !== undefined) plainOptions(supplied.onionSkin);
    const options = supplied === undefined ? {} : optionsSchema.parse(supplied);
    validateSprite(sprite);
    const rect = region ?? { x: 0, y: 0, width: sprite.width, height: sprite.height };
    if (rect.x + rect.width > sprite.width || rect.y + rect.height > sprite.height)
      throw new RangeError("Composite region must lie within sprite bounds");
    integer(frameIndex, "frameIndex", 0, sprite.frames.length - 1);
    const palette = options.palette;
    let visits = 0;
    const guardVisits = (count: number) => {
      visits += count;
      if (visits > MAX_VISITS) throw new RangeError("Compositor exceeds 16,777,216 pixel visits");
    };
    if (sprite.colorMode === "indexed") {
      if (!palette || palette.id !== sprite.paletteId)
        throw new RangeError("Indexed sprite requires its matching palette");
      if (palette.colors[0]?.a !== 0)
        throw new RangeError("Indexed palette zero must be transparent");
      const checked = new Set<Uint8Array | Uint8ClampedArray>();
      for (const buffer of [
        ...sprite.cels.map((cel) => cel.buffer),
        ...(sprite.tilemaps ?? []).flatMap((map) => map.tiles),
      ]) {
        if (checked.has(buffer.data)) continue;
        checked.add(buffer.data);
        guardVisits(buffer.data.length);
        for (const index of buffer.data) {
          if (index >= palette.colors.length)
            throw new RangeError("Pixel index does not exist in palette");
        }
      }
    }
    const drawable = sprite.layers.filter((layer) => layer.pins === undefined);
    const children = new Map<string | undefined, Layer[]>();
    for (const layer of drawable) {
      const siblings = children.get(layer.parentId) ?? [];
      siblings.push(layer);
      children.set(layer.parentId, siblings);
    }
    let roots = children.get(undefined) ?? [];
    if (layerIds !== undefined) {
      const ids = z.array(idSchema).parse(layerIds);
      const selected = new Set(ids);
      const requested = sprite.layers.filter((layer) => selected.has(layer.id));
      if (requested.length !== ids.length)
        throw new RangeError("Roots must exist and must not repeat");
      roots = requested.filter((layer) => layer.pins === undefined);
      if (roots.some((layer) => layer.parentId !== roots[0]?.parentId)) {
        throw new RangeError("Roots must be siblings without ancestor overlap");
      }
    }
    const cels = new Map(sprite.cels.map((cel) => [celKey(cel), cel]));
    const tilemaps = new Map(sprite.tilemaps?.map((map) => [map.layerId, map]));
    const versions = new Map(
      drawable.map((layer) => [layer.id, getLayerVersion(sprite, layer.id)]),
    );
    const pixels = rect.width * rect.height;
    const bytes = pixels * 4;
    let groupDepth = 0;
    const node = (layer: Layer, frame: number, enabled: boolean, groups: number): RenderNode => {
      const active = enabled && layer.visible && layer.opacity !== 0;
      const nextGroups = groups + (active && layer.type === "group" ? 1 : 0);
      if (active) groupDepth = Math.max(groupDepth, nextGroups);
      const cel = cels.get(celKey({ layerId: layer.id, frameIndex: frame }));
      const tilemap = tilemaps.get(layer.id);
      const descendants = (children.get(layer.id) ?? []).map((child) =>
        node(child, frame, active, nextGroups),
      );
      if (active && (layer.type === "group" || cel || tilemap)) guardVisits(pixels);
      if (active && tilemap) {
        const width = Math.max(
          0,
          Math.min(rect.x + rect.width, tilemap.columns * tilemap.tileWidth) - rect.x,
        );
        const height = Math.max(
          0,
          Math.min(rect.y + rect.height, tilemap.rows * tilemap.tileHeight) - rect.y,
        );
        guardVisits(width * height);
      }
      if (active && cel) {
        const width = Math.max(
          0,
          Math.min(rect.x + rect.width, cel.x + cel.buffer.width) - Math.max(rect.x, cel.x),
        );
        const height = Math.max(
          0,
          Math.min(rect.y + rect.height, cel.y + cel.buffer.height) - Math.max(rect.y, cel.y),
        );
        guardVisits(width * height);
      }
      const own = JSON.stringify([
        layer,
        versions.get(layer.id),
        tilemap ? this.identity(tilemap) : null,
        cel
          ? [
              cel.x,
              cel.y,
              cel.buffer.width,
              cel.buffer.height,
              cel.buffer.colorMode,
              this.identity(cel.buffer.data),
              cel.linkedTo,
              cel.linkedTo ? versions.get(cel.linkedTo.layerId) : 0,
            ]
          : null,
      ]);
      return {
        layer,
        cel,
        tilemap,
        children: descendants,
        signature: `${own}[${descendants.map((child) => child.signature).join(",")}]`,
      };
    };
    const order: number[] = [];
    const onion = options.onionSkin;
    if (onion) {
      for (let distance = Math.max(onion.previous, onion.next); distance > 0; distance--) {
        if (distance <= onion.previous && frameIndex - distance >= 0)
          order.push(frameIndex - distance);
        if (distance <= onion.next && frameIndex + distance < sprite.frames.length)
          order.push(frameIndex + distance);
      }
    }
    order.push(frameIndex);
    const plans = order.map((frame) => {
      const nodes = roots.map((layer) => node(layer, frame, true, 0));
      return {
        frameIndex: frame,
        roots: nodes,
        signature: nodes.map((entry) => entry.signature).join(";"),
      };
    });
    // Explicit raster loops/copies; indexed validation scans also consume this budget.
    guardVisits(pixels * (onion ? order.length + 1 : 1));
    // Requested-region backdrops, recursive group/leaf images and output copy; cache is separate.
    if ((groupDepth + (onion ? 4 : 3)) * bytes > MAX_BYTES) {
      throw new RangeError("Compositor render scratch exceeds 64 MiB");
    }
    return {
      sprite,
      rect,
      palette,
      options,
      frames: plans,
      rootsKey: JSON.stringify(roots.map((layer) => layer.id)),
      prefix: `${this.identity(sprite)}:${JSON.stringify([sprite.width, sprite.height, rect, sprite.colorMode, palette])}:`,
    };
  }

  private renderNode(
    plan: RenderPlan,
    frameIndex: number,
    node: RenderNode,
  ): RgbaBuffer | undefined {
    const { layer, cel, tilemap } = node;
    if (!layer.visible || layer.opacity === 0 || (layer.type === "tilemap" && !tilemap))
      return undefined;
    if (layer.type === "image" && !cel) return undefined;
    const key = `${this.identity(plan.sprite)}:layer:${frameIndex}:${layer.id}`;
    const signature = plan.prefix + node.signature;
    const cached = this.cached(key, signature);
    if (cached !== undefined) return cached;
    const result = image(plan.rect);
    if (layer.type === "group") {
      for (const child of node.children) {
        const source = this.renderNode(plan, frameIndex, child);
        if (source) blend(result, source, child.layer.blendMode, child.layer.opacity);
      }
    } else if (tilemap) {
      // Sample only intersecting pixels, undoing output flips then clockwise rotation.
      for (
        let y = plan.rect.y;
        y < Math.min(plan.rect.y + result.height, tilemap.rows * tilemap.tileHeight);
        y++
      )
        for (
          let x = plan.rect.x;
          x < Math.min(plan.rect.x + result.width, tilemap.columns * tilemap.tileWidth);
          x++
        ) {
          const ref =
            tilemap.cells[
              Math.floor(y / tilemap.tileHeight) * tilemap.columns +
                Math.floor(x / tilemap.tileWidth)
            ];
          if (!ref) continue;
          const tile = tilemap.tiles[ref.tileIndex];
          if (!tile) throw new Error("Tile reference does not exist");
          const u = ref.flipX ? tile.width - 1 - (x % tile.width) : x % tile.width;
          const v = ref.flipY ? tile.height - 1 - (y % tile.height) : y % tile.height;
          const sourceIndex = ref.rotate90
            ? (tile.height - 1 - u) * tile.width + v
            : v * tile.width + u;
          const offset = ((y - plan.rect.y) * result.width + x - plan.rect.x) * 4;
          if (tile.colorMode === "rgba")
            write(result.data, offset, read(tile.data, sourceIndex * 4));
          else {
            const index = tile.data[sourceIndex] as number;
            if (index !== 0) write(result.data, offset, plan.palette?.colors[index] as RGBA);
          }
        }
    } else if (cel) {
      for (
        let y = Math.max(plan.rect.y, cel.y);
        y < Math.min(plan.rect.y + plan.rect.height, cel.y + cel.buffer.height);
        y++
      ) {
        for (
          let x = Math.max(plan.rect.x, cel.x);
          x < Math.min(plan.rect.x + plan.rect.width, cel.x + cel.buffer.width);
          x++
        ) {
          const sourceIndex = (y - cel.y) * cel.buffer.width + x - cel.x;
          const targetOffset = ((y - plan.rect.y) * plan.rect.width + x - plan.rect.x) * 4;
          if (cel.buffer.colorMode === "rgba")
            write(result.data, targetOffset, read(cel.buffer.data, sourceIndex * 4));
          else {
            const index = cel.buffer.data[sourceIndex] as number;
            if (index !== 0) write(result.data, targetOffset, plan.palette?.colors[index] as RGBA);
          }
        }
      }
    }
    return this.retain(key, signature, result);
  }

  private renderFrame(plan: RenderPlan, frame: FramePlan): RgbaBuffer {
    const key = `${this.identity(plan.sprite)}:frame:${frame.frameIndex}:${plan.rootsKey}`;
    const signature = plan.prefix + frame.signature;
    const cached = this.cached(key, signature);
    if (cached !== undefined) return cached;
    const result = image(plan.rect);
    for (const root of frame.roots) {
      const source = this.renderNode(plan, frame.frameIndex, root);
      if (source) blend(result, source, root.layer.blendMode, root.layer.opacity);
    }
    return this.retain(key, signature, result);
  }

  private render(plan: RenderPlan): RgbaBuffer {
    const current = plan.frames[plan.frames.length - 1] as FramePlan;
    const onion = plan.options.onionSkin;
    if (!onion || plan.frames.length === 1) {
      const frame = this.renderFrame(plan, current);
      return { ...frame, data: frame.data.slice() };
    }
    const key = `${this.identity(plan.sprite)}:onion:${current.frameIndex}:${plan.rootsKey}`;
    const signature =
      plan.prefix +
      JSON.stringify(onion) +
      plan.frames.map((frame) => `${frame.frameIndex}:${frame.signature}`).join(";");
    const cached = this.cached(key, signature);
    if (cached !== undefined) return { ...cached, data: cached.data.slice() };
    const result = image(plan.rect);
    for (const frame of plan.frames) {
      const source = this.renderFrame(plan, frame);
      if (frame === current) blend(result, source, "normal", 255);
      else
        blend(
          result,
          source,
          "normal",
          255,
          frame.frameIndex < current.frameIndex ? onion.previousTint : onion.nextTint,
          onion.opacity,
        );
    }
    this.retain(key, signature, result);
    return { ...result, data: result.data.slice() };
  }

  /** Internal isolated-root entry used by the pure compositeLayers API. */
  static compositeLayers(
    sprite: Sprite,
    frameIndex: number,
    layerIds: readonly string[],
    options?: { palette?: Palette; region?: CompositeRect },
  ): RgbaBuffer {
    if (options !== undefined) {
      plainOptions(options);
      layerOptionsSchema.parse(options);
    }
    z.array(idSchema).parse(layerIds);
    const compositor = new Compositor();
    return compositor.render(
      compositor.prepare(
        sprite,
        frameIndex,
        options?.palette === undefined ? undefined : { palette: options.palette },
        layerIds,
        options?.region,
      ),
    );
  }
}

export function composite(
  sprite: Sprite,
  frameIndex: number,
  options?: CompositeOptions,
): RgbaBuffer {
  return new Compositor().composite(sprite, frameIndex, options);
}

/** Reference instructions are editor-only; callers skip entries whose visible flag is false. */
export function composeWithReferences(
  sprite: Sprite,
  frameIndex: number,
  options?: CompositeOptions & { includeReferences?: boolean },
): { art: RgbaBuffer; references: Record<RefImage["placement"], RefImage[]> } {
  if (options !== undefined) plainOptions(options);
  const { includeReferences, ...artOptions } = options ?? {};
  if (includeReferences !== undefined && typeof includeReferences !== "boolean")
    throw new TypeError("includeReferences must be a boolean");
  const art = composite(sprite, frameIndex, artOptions);
  const references: Record<RefImage["placement"], RefImage[]> = { below: [], above: [], side: [] };
  if (includeReferences) {
    for (const reference of sprite.references ?? []) {
      references[reference.placement].push({
        ...reference,
        sourceInfo: { ...reference.sourceInfo },
      });
    }
  }
  return { art, references };
}

export function compositeLayers(
  sprite: Sprite,
  frameIndex: number,
  layerIds: readonly string[],
  options?: { palette?: Palette; region?: CompositeRect },
): RgbaBuffer {
  return Compositor.compositeLayers(sprite, frameIndex, layerIds, options);
}
