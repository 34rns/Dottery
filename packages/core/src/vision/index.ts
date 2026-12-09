import { indexedToRgba } from "../image/conversion.js";
import type { Palette, PixelBuffer, RgbaBuffer } from "../model/schemas.js";
import { validateBuffer } from "../raster/internal.js";

export { renderAnimationInspection } from "./inspection-animation.js";
export { colorReport } from "./inspection-colors.js";
export { renderZoomCropRegions } from "./inspection-crops.js";
export { renderLayerInspection } from "./inspection-layers.js";
export { type InspectionSheet, renderInspectionSheet } from "./inspection-sheet.js";
export {
  contextBackgroundIds,
  inspectionViewIds,
  paletteIndexColor,
  renderInContext,
  renderViews,
  renderZoomCrops,
} from "./inspection-views.js";
export type { PixelMatches } from "./internal.js";
export { boundingBox, colorCounts, diffBuffers, findColor, symmetryMismatches } from "./measure.js";
export {
  type Filmstrip,
  type FilmstripOptions,
  type Preview,
  type PreviewOptions,
  renderFilmstrip,
  renderPreview,
} from "./render.js";
export { type RegionText, regionText, textBuffer } from "./text.js";

/** Expand raw indices without layer opacity/visibility; return owned RGBA bytes in either mode. */
export function toRgba(buffer: PixelBuffer, palette?: Palette): RgbaBuffer {
  validateBuffer(buffer);
  if (buffer.colorMode === "indexed") {
    if (palette === undefined) throw new TypeError("An indexed buffer requires a palette");
    return indexedToRgba(buffer, palette);
  }
  return { ...buffer, data: new Uint8ClampedArray(buffer.data) };
}
