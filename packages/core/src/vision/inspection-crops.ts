import type { RasterImage } from "../formats/png.js";
import { plainOptions, validateRasterImage } from "../formats/slice-schemas.js";
import { integer, MAX_COORDINATE, type Rect } from "../raster/internal.js";
import { drawInspectionText, inspectionTextWidth } from "./inspection-font.js";
import {
  checkInspectionCount,
  DEFAULT_INSPECTION_SCALE,
  INSPECTION_SIDE_LIMIT,
  type InspectionSheet,
  paintInspectionArt,
  renderInspectionCells,
} from "./inspection-sheet.js";

const AUTO_CROP_SIDE = 64;
const ink = [0, 0, 0, 255];

function checkedRegion(input: Rect): Rect {
  plainOptions(input);
  const { x, y, width, height } = input;
  integer(x, "Crop x");
  integer(y, "Crop y");
  integer(width, "Crop width", 1, INSPECTION_SIDE_LIMIT);
  integer(height, "Crop height", 1, INSPECTION_SIDE_LIMIT);
  integer(x + width - 1, "Crop right coordinate", -MAX_COORDINATE, MAX_COORDINATE);
  integer(y + height - 1, "Crop bottom coordinate", -MAX_COORDINATE, MAX_COORDINATE);
  return { x, y, width, height };
}

function autoRegion(source: RasterImage): Rect {
  let left = source.width;
  let right = -1;
  let top = source.height;
  let bottom = -1;
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      if (source.data[(y * source.width + x) * 4 + 3] === 0) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right === -1)
    return {
      x: 0,
      y: 0,
      width: Math.min(source.width, AUTO_CROP_SIDE),
      height: Math.min(source.height, AUTO_CROP_SIDE),
    };

  const paddedWidth = right - left + 3;
  const paddedHeight = bottom - top + 3;
  if (paddedWidth <= AUTO_CROP_SIDE && paddedHeight <= AUTO_CROP_SIDE)
    return { x: left - 1, y: top - 1, width: paddedWidth, height: paddedHeight };

  // A big, sparse sprite can have an empty center. Anchor to the nearest occupied pixel.
  const centerX2 = left + right;
  const centerY2 = top + bottom;
  let focusX = left;
  let focusY = top;
  let best = Infinity;
  for (let y = top; y <= bottom; y++) {
    for (let x = left; x <= right; x++) {
      if (source.data[(y * source.width + x) * 4 + 3] === 0) continue;
      const distance = (2 * x - centerX2) ** 2 + (2 * y - centerY2) ** 2;
      if (distance >= best) continue;
      focusX = x;
      focusY = y;
      best = distance;
    }
  }
  const width = Math.min(AUTO_CROP_SIDE, paddedWidth);
  const height = Math.min(AUTO_CROP_SIDE, paddedHeight);
  return {
    x: Math.max(left - 1, Math.min(focusX - Math.floor(width / 2), right + 2 - width)),
    y: Math.max(top - 1, Math.min(focusY - Math.floor(height / 2), bottom + 2 - height)),
    width,
    height,
  };
}

function maxNumericWidth(first: number, last: number): number {
  return Math.max(inspectionTextWidth(String(first)), inspectionTextWidth(String(last)));
}

function checkedRegions(regions: readonly Rect[]): Rect[] {
  checkInspectionCount(regions, "Crop regions");
  return Array.from({ length: regions.length }, (_, index) =>
    checkedRegion(regions[index] as Rect),
  );
}

function renderCropSheet(
  regions: Rect[],
  scale: number,
  paintRegion: (image: RasterImage, rect: Rect, fittedScale: number, region: Rect) => void,
): InspectionSheet & { regions: Rect[] } {
  const sheet = renderInspectionCells(
    regions.map((region, index) => {
      const { x, y, width, height } = region;
      const xLabelWidth = maxNumericWidth(x, x + width - 1);
      const yLabelWidth = maxNumericWidth(y, y + height - 1);
      return {
        label: `Crop ${index + 1} (${x},${y})`,
        width,
        height,
        scale,
        insets: { left: yLabelWidth + 2, top: 8, right: xLabelWidth - 1, bottom: 4 },
        draw(image: RasterImage, rect: Rect, fitted: number) {
          const xStep = Math.ceil((xLabelWidth + 1) / fitted);
          const yStep = Math.ceil(6 / fitted);
          for (let column = 0; column < width; column += xStep) {
            const px = rect.x + column * fitted;
            drawInspectionText(image, String(x + column), px, rect.y - 7);
            image.data.set(ink, ((rect.y - 1) * image.width + px) * 4);
          }
          for (let row = 0; row < height; row += yStep) {
            const py = rect.y + row * fitted;
            const text = String(y + row);
            drawInspectionText(image, text, rect.x - 2 - inspectionTextWidth(text), py);
            image.data.set(ink, (py * image.width + rect.x - 1) * 4);
          }
          paintRegion(image, rect, fitted, region);
        },
      };
    }),
  );
  return { ...sheet, regions };
}

/** Rulers are outside the art rectangle, whose origin maps to regions[i].x/y. */
export function renderZoomCrops(
  source: RasterImage,
  requestedRegions?: readonly Rect[],
  scale = DEFAULT_INSPECTION_SCALE,
): InspectionSheet & { regions: Rect[] } {
  validateRasterImage(source);
  integer(scale, "Scale", 1, Number.MAX_SAFE_INTEGER);
  const regions =
    requestedRegions === undefined ? [autoRegion(source)] : checkedRegions(requestedRegions);
  return renderCropSheet(regions, scale, (image, rect, fitted, region) =>
    paintInspectionArt(image, source, rect, fitted, region),
  );
}

/** After fitting the whole sheet, fetch each exact-size region, including any caller-supplied padding. */
export function renderZoomCropRegions(
  regions: readonly Rect[],
  regionImage: (region: Rect) => RasterImage,
  scale = DEFAULT_INSPECTION_SCALE,
): InspectionSheet & { regions: Rect[] } {
  integer(scale, "Scale", 1, Number.MAX_SAFE_INTEGER);
  if (typeof regionImage !== "function")
    throw new TypeError("Expected a crop region image callback");
  return renderCropSheet(checkedRegions(regions), scale, (image, rect, fitted, region) => {
    const raster = regionImage({ ...region });
    validateRasterImage(raster);
    if (raster.width !== region.width || raster.height !== region.height)
      throw new RangeError("Crop image dimensions must match the requested region");
    paintInspectionArt(image, raster, rect, fitted);
  });
}
