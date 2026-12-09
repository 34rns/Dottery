import { read, write } from "../raster/internal.js";
import { transformBuffer, transformSelectionRegion } from "../transform/index.js";
import { decodeSpriteSelection } from "./drawing.js";
import type { LeafCommandData } from "./schemas.js";
import type { resolveTarget } from "./target.js";

/** Produces exact replacement pixels; transparent selected members also replace destinations. */
export function transformCommand(
  command: Extract<LeafCommandData, { type: "Transform" }>,
  target: ReturnType<typeof resolveTarget>,
): Set<number> {
  const { buffer, addressed } = target;
  const { operation, scope, selection: encoded } = command.params;
  const selection = encoded === undefined ? undefined : decodeSpriteSelection(encoded, target);
  if (scope === "selection") {
    if (!selection) throw new TypeError("Selection scope requires a selection mask");
    return transformSelectionRegion(buffer, selection, operation, {
      x: -addressed.x,
      y: -addressed.y,
    });
  }
  const changed = new Set<number>();
  const zero = buffer.colorMode === "indexed" ? 0 : { r: 0, g: 0, b: 0, a: 0 };
  const transformed = transformBuffer(buffer, operation);
  for (let y = 0; y < buffer.height; y++)
    for (let x = 0; x < buffer.width; x++)
      write(
        buffer,
        y * buffer.width + x,
        x < transformed.width && y < transformed.height
          ? read(transformed, y * transformed.width + x)
          : zero,
        changed,
      );
  return changed;
}
