import { z } from "zod";
import type { RgbaBuffer } from "./model/schemas.js";

export const qualityCategories = [
  "readability",
  "palette",
  "line",
  "shading",
  "clusters",
  "anti_aliasing",
  "geometry",
  "animation",
  "reference",
  "style",
] as const;
export type QualityCategory = (typeof qualityCategories)[number];
export const qualityRubricSchema = z.strictObject({
  categories: z.array(z.enum(qualityCategories)).min(1).max(10).optional(),
  symmetry: z.enum(["horizontal", "vertical", "both"]).optional(),
  tileable: z.enum(["x", "y", "both"]).optional(),
  expectedProportions: z
    .strictObject({
      width: z.number().int().min(1).max(2048),
      height: z.number().int().min(1).max(2048),
    })
    .optional(),
  colorLimit: z.number().int().min(1).max(256).optional(),
  lightDirection: z
    .enum([
      "top",
      "top-right",
      "right",
      "bottom-right",
      "bottom",
      "bottom-left",
      "left",
      "top-left",
    ])
    .optional(),
  loop: z.boolean().optional(),
});
export type QualityRubric = z.infer<typeof qualityRubricSchema>;
export type QualityFrame = {
  frame: number;
  image: RgbaBuffer;
  offset: { x: number; y: number };
  durationMs: number;
};
export type QualityFinding = {
  category: QualityCategory;
  code: string;
  frame: number;
  x: number;
  y: number;
  severity: "low" | "medium" | "high";
  message: string;
  width?: number;
  height?: number;
};
export type ReportFinding = (finding: QualityFinding) => void;
