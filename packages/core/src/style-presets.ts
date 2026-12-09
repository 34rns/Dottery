import { hexToRgba } from "./color/index.js";
import { type StyleBible, styleBibleSchema } from "./model/schemas.js";

export const stylePresetIds = Object.freeze([
  "game-boy-4-color",
  "nes-style",
  "16-bit-console",
  "modern-high-detail",
  "minimalist-icon",
  "isometric-tile-set",
] as const);

type StylePresetId = (typeof stylePresetIds)[number];

const gameBoyRamp = ["192820", "536742", "95a86a", "d8df9e"].map(hexToRgba);
const nesSubpalettes = [
  ["302448", "6d57aa", "b5a0f2"],
  ["243354", "2b6bb6", "85c5ef"],
  ["34321b", "8b6527", "edc653"],
  ["431c30", "a9444c", "f18c6b"],
].map((ramp) => ramp.map(hexToRgba));
const consoleRamps = [
  ["182139", "294a63", "317b84", "63b5ad", "b5e7d6"],
  ["422139", "843942", "bd634a", "ef9c5a", "ffe7a5"],
  ["312142", "634263", "946b84", "c69cad", "f7d6d6"],
].map((ramp) => ramp.map(hexToRgba));
const modernInk = hexToRgba("1b202e");
const modernRamps = [
  ["28394f", "3a536b", "57768b", "7d9aab", "acbfca", "dde9e6"],
  ["362a46", "67415b", "a15e71", "cb856f", "ebae83", "ffdbab"],
  ["193843", "2b5859", "3c7e72", "67a88b", "a8cbaa", "e3edd2"],
  ["272b59", "3e4286", "6060ad", "8781c5", "b8a3dc"],
].map((ramp) => ramp.map(hexToRgba));
const tileRamps = [
  ["3b483b", "617049", "82945b", "b0ba7a"],
  ["3a344d", "5c546c", "827c8c", "afaab2"],
  ["4c372d", "7a5840", "a77d59", "d9b587"],
].map((ramp) => ramp.map(hexToRgba));

const presets = {
  "game-boy-4-color": {
    bible: {
      name: "Game Boy 4-color",
      palette: gameBoyRamp,
      ramps: [gameBoyRamp],
      shadingLevels: 4,
      maxClustersPer100Pixels: 20,
      clusterRules: { connectivity: 8 },
    },
    guidance: [
      "The screen has four visible shades. Each hardware object sprite can use at most three visible shades plus transparency; a background tile can use all four shades.",
      "Build on an 8×8 tile grid. For hardware object sprites, plan for 8×8 or 8×16 cells and check that each uses the correct shade mapping.",
      "Block in the major light and shadow shapes first. Keep checker dithering in small patches where an intermediate value helps the form read at 1×.",
    ],
  },
  "nes-style": {
    bible: {
      name: "NES-style",
      palette: nesSubpalettes.flat(),
      ramps: nesSubpalettes,
      shadingLevels: 3,
      maxClustersPer100Pixels: 25,
      clusterRules: { connectivity: 8 },
    },
    guidance: [
      "The project sprite style provides 12 visible colors across four subpalettes; treat each listed ramp as one subpalette.",
      "Each hardware sprite must select a single subpalette: at most three visible colors plus one transparent index. A larger actor may mix subpalettes across separate hardware sprites. Check these assignments by cell; the style checker sees the composited artwork.",
      "Review individual 8×8 or 8×16 hardware sprite cells. On hardware, check the limits of 64 sprites total and eight per scanline. Background palettes are separate and share one backdrop color.",
      "Use the provided RGB swatches as an art target; map them to supported PPU palette indices for hardware export.",
    ],
  },
  "16-bit-console": {
    bible: {
      name: "16-bit console style",
      palette: consoleRamps.flat(),
      ramps: consoleRamps,
      lightDirection: "top-left",
      shadingLevels: 5,
      maxClustersPer100Pixels: 25,
      clusterRules: { connectivity: 8 },
    },
    guidance: [
      "For a 4bpp-style sprite, use up to 15 visible colors and reserve index 0 for transparency when packing. The palette follows an RGB555-style grid, with five bits per color channel.",
      "Work in multiples of eight pixels for tile-based export and check the palette and object budgets on your actual target.",
      "Give each material a broad midtone. Reserve the brightest shade for a small highlight that explains the surface or light direction.",
    ],
  },
  "modern-high-detail": {
    bible: {
      name: "Modern high-detail pixel art",
      palette: [modernInk, ...modernRamps.flat()],
      ramps: modernRamps,
      outlineRule: "selective",
      outlineColors: [modernInk],
      lightDirection: "top-left",
      shadingLevels: 5,
      maxClustersPer100Pixels: 30,
      clusterRules: { connectivity: 8 },
    },
    guidance: [
      "For a focal sprite, start at 48–96 px on the longest side. Read the silhouette at 1× before adding texture or small accents.",
      "Place small accent clusters where a material changes, a form turns, or the eye should land. If you soften a curve by hand, use opaque ramp colors and check for halos on the intended background.",
    ],
  },
  "minimalist-icon": {
    bible: {
      name: "Minimalist icon",
      palette: ["24313d", "23a991", "fff3d9"].map(hexToRgba),
      maxClustersPer100Pixels: 15,
      clusterRules: { minPixels: 2, connectivity: 8 },
    },
    guidance: [
      "Start on a 16×16 or 24×24 grid with a consistent clear margin. Use solid fills to express one idea and keep negative-space cuts open at 1×.",
      "Test the same silhouette on light and dark UI panels. Keep the accent to one area and skip an outline ring, dithering and decorative shading.",
    ],
  },
  "isometric-tile-set": {
    bible: {
      name: "Isometric tile set",
      palette: tileRamps.flat(),
      ramps: tileRamps,
      lightDirection: "top-left",
      shadingLevels: 4,
      maxClustersPer100Pixels: 20,
      clusterRules: { connectivity: 8 },
    },
    guidance: [
      "Use a 2:1 dimetric diamond, for example a 32×16 top-face footprint with repeating two-over, one-down steps. Give every tile the same ground anchor so taller art extends above it.",
      "Choose consistent values for the top, left and right faces, with the top lightest and the right darkest. Use one vertical height unit throughout the set.",
      "Preview neighbor pairs and a repeated 3×3 grid at 1×. Check edge color continuity, prop overlaps and pivot alignment before export.",
    ],
  },
} satisfies Record<StylePresetId, { bible: Omit<StyleBible, "id">; guidance: string[] }>;

/** Return owned copies of the style rules and guidance for checks outside the style validator. */
export function getStylePreset(id: StylePresetId): { bible: StyleBible; guidance: string[] } {
  const { bible, guidance } = presets[id];
  return { bible: styleBibleSchema.parse({ id, ...bible }), guidance: [...guidance] };
}
