import type { PixelBuffer, Project } from "../model/schemas.js";
import type { CelTarget } from "./schemas.js";
import { resolveTarget } from "./target.js";

/** Metadata is schema-owned; detach each touched owner once, including all its linked placements. */
export function detachTarget(
  project: Project,
  target: CelTarget,
  copied: Set<PixelBuffer["data"]>,
): void {
  const { sprite, buffer } = resolveTarget(project, target);
  if (copied.has(buffer.data)) return;
  const next: PixelBuffer =
    buffer.colorMode === "rgba"
      ? { ...buffer, data: new Uint8ClampedArray(buffer.data) }
      : { ...buffer, data: new Uint8Array(buffer.data) };
  for (const cel of sprite.cels) if (cel.buffer.data === buffer.data) cel.buffer = next;
  copied.add(next.data);
}
