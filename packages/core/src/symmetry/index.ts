import { z } from "zod";
import { MAX_DIMENSION } from "../model/schemas.js";
import { integer, MAX_COORDINATE, type Point, point } from "../raster/internal.js";

const doubled = z
  .number()
  .int()
  .min(-2 * MAX_COORDINATE)
  .max(2 * MAX_COORDINATE);
const symmetrySchema = z.discriminatedUnion("mode", [
  z.strictObject({ mode: z.literal("none") }),
  z.strictObject({ mode: z.literal("horizontal"), axisX2: doubled }),
  z.strictObject({ mode: z.literal("vertical"), axisY2: doubled }),
  z.strictObject({ mode: z.literal("both"), axisX2: doubled, axisY2: doubled }),
  z.strictObject({
    mode: z.literal("radial"),
    centerX2: doubled,
    centerY2: doubled,
    count: z.number().int().min(2).max(64),
  }),
]);
const tileSchema = z.enum(["none", "x", "y", "both"]);
export type Symmetry = z.infer<typeof symmetrySchema>;
export type TileMode = z.infer<typeof tileSchema>;

export function validateSymmetry(input: unknown): Symmetry {
  if (
    typeof input !== "object" ||
    input === null ||
    (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null) ||
    Reflect.ownKeys(input).some(
      (key) =>
        typeof key !== "string" ||
        !Object.hasOwn(Object.getOwnPropertyDescriptor(input, key) ?? {}, "value"),
    )
  )
    throw new TypeError("Expected plain symmetry object");
  return symmetrySchema.parse(input);
}

export function validateTileMode(input: unknown): TileMode {
  return tileSchema.parse(input);
}

/** Validate/own configuration once for raster loops. Returned mapper still validates
 * every source point; at most 64 spokes and 64 retained output points per call.
 * Axes and centers use doubled units bounded to +/-2,000,000; source points
 * use P3's +/-1,000,000 bound, keeping every integer reflection exact.
 */
export function prepareDrawingMapper(
  width: number,
  height: number,
  symmetry: Symmetry = { mode: "none" },
  tile: TileMode = "none",
): (source: Point) => Point[] {
  integer(width, "drawing width", 1, MAX_DIMENSION);
  integer(height, "drawing height", 1, MAX_DIMENSION);
  const config = validateSymmetry(symmetry);
  const mode = validateTileMode(tile);
  const wrapX = mode === "x" || mode === "both";
  const wrapY = mode === "y" || mode === "both";
  const spokes =
    config.mode === "radial"
      ? Array.from({ length: config.count }, (_, i) => {
          const quarter = (i * 4) / config.count;
          const angle = (i * 2 * Math.PI) / config.count;
          return {
            quarter: Number.isInteger(quarter) ? quarter : undefined,
            cos: Math.cos(angle),
            sin: Math.sin(angle),
          };
        })
      : [];
  return (source) => {
    point(source);
    const result: Point[] = [];
    const seen = new Set<number>();
    const emit = (x: number, y: number) => {
      if (wrapX) x = ((x % width) + width) % width;
      if (wrapY) y = ((y % height) + height) % height;
      if (x < 0 || y < 0 || x >= width || y >= height) return;
      const key = y * width + x;
      if (seen.has(key)) return;
      seen.add(key);
      result.push({ x: x === 0 ? 0 : x, y: y === 0 ? 0 : y });
    };
    const { x, y } = source;
    switch (config.mode) {
      case "none":
        emit(x, y);
        break;
      case "horizontal":
        emit(x, y);
        emit(config.axisX2 - x, y);
        break;
      case "vertical":
        emit(x, y);
        emit(x, config.axisY2 - y);
        break;
      case "both":
        emit(x, y);
        emit(config.axisX2 - x, y);
        emit(x, config.axisY2 - y);
        emit(config.axisX2 - x, config.axisY2 - y);
        break;
      case "radial": {
        const dx2 = x * 2 - config.centerX2;
        const dy2 = y * 2 - config.centerY2;
        for (const spoke of spokes) {
          let rx2: number;
          let ry2: number;
          switch (spoke.quarter) {
            case 0:
              rx2 = dx2;
              ry2 = dy2;
              break;
            case 1:
              rx2 = -dy2;
              ry2 = dx2;
              break;
            case 2:
              rx2 = -dx2;
              ry2 = -dy2;
              break;
            case 3:
              rx2 = dy2;
              ry2 = -dx2;
              break;
            default:
              rx2 = spoke.cos * dx2 - spoke.sin * dy2;
              ry2 = spoke.sin * dx2 + spoke.cos * dy2;
          }
          // Exact quarter-turn intermediates; all destination ties round toward +infinity.
          emit(
            Math.floor((config.centerX2 + rx2) / 2 + 0.5),
            Math.floor((config.centerY2 + ry2) / 2 + 0.5),
          );
        }
      }
    }
    return result;
  };
}

export function mapDrawingPoint(
  source: Point,
  width: number,
  height: number,
  symmetry?: Symmetry,
  tile?: TileMode,
): Point[] {
  return prepareDrawingMapper(width, height, symmetry, tile)(source);
}
