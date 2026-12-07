import { createIndexedBuffer } from "../model/factories.js";
import { copyRegion } from "../raster/buffer.js";
import { plot, read, write } from "../raster/internal.js";
import { selectionBounds, selectionContains } from "../selection/index.js";
import { transformBuffer, transformSelectedBuffer } from "../transform/index.js";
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
  const changed = new Set<number>();
  const zero = buffer.colorMode === "indexed" ? 0 : { r: 0, g: 0, b: 0, a: 0 };
  if (scope !== "selection") {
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
  if (!selection) throw new TypeError("Selection scope requires a selection mask");
  const bounds = selectionBounds(selection);
  if (!bounds) return changed;
  const anchorX = bounds.x - addressed.x;
  const anchorY = bounds.y - addressed.y;
  const source = copyRegion(buffer, { ...bounds, x: anchorX, y: anchorY });
  if (!source) return changed;
  const membership = createIndexedBuffer(bounds.width, bounds.height);
  const discarded = new Set<number>();
  for (let y = 0; y < bounds.height; y++)
    for (let x = 0; x < bounds.width; x++) {
      const index = y * bounds.width + x;
      if (selectionContains(selection, bounds.x + x, bounds.y + y)) membership.data[index] = 1;
      else write(source, index, zero, discarded);
    }
  // Movement translates the original membership; standalone fixed-size shift would clip it.
  const { content, membership: members } =
    operation.type === "shift"
      ? { content: source, membership }
      : transformSelectedBuffer(source, membership, operation);
  for (let y = 0; y < bounds.height; y++)
    for (let x = 0; x < bounds.width; x++)
      if (membership.data[y * bounds.width + x])
        plot(buffer, anchorX + x, anchorY + y, zero, changed);
  for (let y = 0; y < content.height; y++)
    for (let x = 0; x < content.width; x++) {
      if (!members.data[y * members.width + x]) continue;
      let dx = anchorX + x;
      let dy = anchorY + y;
      if (operation.type === "shift") {
        dx += operation.dx;
        dy += operation.dy;
        // Content moves wrap in addressed cel-local dimensions, independently on each axis.
        if (operation.wrapX) dx = ((dx % buffer.width) + buffer.width) % buffer.width;
        if (operation.wrapY) dy = ((dy % buffer.height) + buffer.height) % buffer.height;
      }
      plot(buffer, dx, dy, read(content, y * content.width + x), changed);
    }
  return changed;
}
