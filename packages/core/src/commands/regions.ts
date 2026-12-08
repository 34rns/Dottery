import { type Project, projectSchema } from "../model/schemas.js";
import { copyPatch, type Patch } from "./patch.js";

export interface PixelPatchRegion {
  spriteId: string;
  frameIndex: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Conservative sprite-space invalidation for every placement of a changed owner. */
export function pixelPatchRegions(project: Project, input: Patch): PixelPatchRegion[] | null {
  projectSchema.parse(project);
  const patch = copyPatch(input);
  if (patch.projectId !== project.id) throw new Error("Patch project ID does not match");
  if (patch.changes.some((change) => change.kind === "value")) return null;
  const regions = new Map<string, PixelPatchRegion>();
  for (const change of patch.changes) {
    if (change.kind !== "pixels") continue;
    const sprite = project.sprites.find((sprite) => sprite.id === change.target.spriteId);
    const owner = sprite?.cels.find(
      (cel) => cel.layerId === change.target.layerId && cel.frameIndex === change.target.frameIndex,
    );
    if (
      !sprite ||
      !owner ||
      owner.linkedTo ||
      owner.buffer.width !== change.width ||
      owner.buffer.height !== change.height ||
      owner.buffer.colorMode !== change.colorMode
    )
      throw new Error("Pixel regions require a matching canonical owner and buffer");
    for (const cel of sprite.cels) {
      if (cel.buffer.data !== owner.buffer.data) continue;
      const key = JSON.stringify([sprite.id, cel.frameIndex]);
      for (const pixel of change.pixels) {
        const x = (pixel.index % change.width) + cel.x;
        const y = Math.floor(pixel.index / change.width) + cel.y;
        if (x < 0 || y < 0 || x >= sprite.width || y >= sprite.height) continue;
        const old = regions.get(key);
        if (!old)
          regions.set(key, {
            spriteId: sprite.id,
            frameIndex: cel.frameIndex,
            x,
            y,
            width: 1,
            height: 1,
          });
        else {
          const right = Math.max(old.x + old.width, x + 1);
          const bottom = Math.max(old.y + old.height, y + 1);
          old.x = Math.min(old.x, x);
          old.y = Math.min(old.y, y);
          old.width = right - old.x;
          old.height = bottom - old.y;
        }
      }
    }
  }
  return [...regions.values()];
}
