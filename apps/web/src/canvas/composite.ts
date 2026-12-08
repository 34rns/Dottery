import { type Project, projectSchema } from "@dottery/core";
import { type Patch, pixelPatchRegions } from "@dottery/core/commands";
import { Compositor } from "@dottery/core/compositor";
import type { RasterImage } from "@dottery/core/formats";

export type DirtyRect = { x: number; y: number; width: number; height: number };
const dirtyImages = new WeakMap<
  RasterImage,
  { dirty: DirtyRect | null; token: object; previous: object | undefined }
>();

/** Transient upload metadata; it never becomes part of a raster/document payload. */
export function imageDirty(image: RasterImage): DirtyRect | null | undefined {
  return dirtyImages.get(image)?.dirty;
}

/** Tokens detect a skipped image without retaining old full-resolution snapshots. */
export function imageFollows(image: RasterImage, previous: RasterImage): boolean {
  const entry = dirtyImages.get(image);
  return !entry || entry.previous === dirtyImages.get(previous)?.token;
}

export function unionRect(a: DirtyRect, b: DirtyRect): DirtyRect {
  const x = Math.min(a.x, b.x),
    y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

/** Results own their pixels, so a later render cannot change an earlier preview/export. */
export class EditorCompositor {
  private readonly compositor = new Compositor();
  private project: Project | undefined;
  private sprite: Project["sprites"][number] | undefined;
  private frame = -1;
  private patch: Patch | undefined;
  private result: { image: RasterImage; dirty: DirtyRect | null } | undefined;

  clear(): void {
    this.compositor.clear();
    this.project = undefined;
    this.sprite = undefined;
    this.patch = undefined;
    this.result = undefined;
  }

  render(
    project: Project,
    spriteId: string,
    frameIndex: number,
    patch?: Patch,
  ): { image: RasterImage; dirty: DirtyRect | null } {
    const sprite = project.sprites.find((entry) => entry.id === spriteId);
    if (!sprite) throw new RangeError("Composite sprite does not exist");
    if (!Number.isInteger(frameIndex) || frameIndex < 0 || frameIndex >= sprite.frames.length)
      throw new RangeError("Composite frame does not exist");
    const same = project === this.project && sprite === this.sprite && frameIndex === this.frame;
    // Pixel-region lookup validates incremental projects; preserve that boundary on full renders.
    if (!patch || !same) projectSchema.parse(project);
    if (same && patch && patch === this.patch && this.result) return this.result;
    const regions = patch && same ? pixelPatchRegions(project, patch) : null;
    const dirty = regions
      ?.filter((region) => region.spriteId === spriteId && region.frameIndex === frameIndex)
      .reduce<DirtyRect | undefined>((area, region) => {
        const rect = { x: region.x, y: region.y, width: region.width, height: region.height };
        return area ? unionRect(area, rect) : rect;
      }, undefined);
    if (regions && !dirty && this.result) {
      this.patch = patch;
      return this.result;
    }
    const rect = dirty ?? { x: 0, y: 0, width: sprite.width, height: sprite.height };
    const palette = project.palettes.find((entry) => entry.id === sprite.paletteId);
    const cropped = this.compositor.compositeRegion(
      sprite,
      frameIndex,
      rect,
      palette ? { palette } : undefined,
    );
    // One native byte copy preserves snapshot ownership; only dirty rows are recomposited.
    const data =
      dirty && this.result ? new Uint8ClampedArray(this.result.image.data) : cropped.data;
    for (let y = 0; dirty && y < rect.height; y++)
      data.set(
        cropped.data.subarray(y * rect.width * 4, (y + 1) * rect.width * 4),
        ((rect.y + y) * sprite.width + rect.x) * 4,
      );
    const image = { width: sprite.width, height: sprite.height, data };
    const result = { image, dirty: dirty ?? null };
    dirtyImages.set(image, {
      dirty: result.dirty,
      token: {},
      previous: this.result ? dirtyImages.get(this.result.image)?.token : undefined,
    });
    this.project = project;
    this.sprite = sprite;
    this.frame = frameIndex;
    this.patch = patch;
    this.result = result;
    return result;
  }
}
