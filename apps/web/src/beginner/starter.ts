import {
  createLayer,
  createProject,
  createRgbaBuffer,
  createSprite,
  MAX_DIMENSION,
  type Project,
} from "@dottery/core";
import { History, serializeBuffer } from "@dottery/core/commands";
import { starterPalettes } from "@dottery/core/palette";
import { fillRect, type Rect } from "@dottery/core/raster";
import { type AnimationPreset, buildAnimationQuickStart } from "@dottery/core/timeline";

export const starterTemplates = [
  { id: "character-16", label: "Character — 16 × 16", width: 16, height: 16, art: "character" },
  { id: "character-32", label: "Character — 32 × 32", width: 32, height: 32, art: "character" },
  { id: "character-64", label: "Character — 64 × 64", width: 64, height: 64, art: "character" },
  { id: "tile-16", label: "Tile — 16 × 16", width: 16, height: 16, art: "tile" },
  { id: "tile-32", label: "Tile — 32 × 32", width: 32, height: 32, art: "tile" },
  { id: "icon-16", label: "Icon — 16 × 16", width: 16, height: 16, art: "icon" },
  { id: "icon-32", label: "Icon — 32 × 32", width: 32, height: 32, art: "icon" },
  { id: "ui-button", label: "UI button — 32 × 16", width: 32, height: 16, art: "button" },
  { id: "empty", label: "Empty custom", width: 32, height: 32, art: "empty" },
] as const;

type Template = (typeof starterTemplates)[number];
export type StarterArt = Template["art"];
export type WizardOptions = {
  kind: "image" | "animation";
  template: Template["id"];
  name: string;
  width: number;
  height: number;
  paletteId: string;
  guides: boolean;
  animationPreset?: AnimationPreset;
  walkFrames?: 4 | 6;
};

export const starterPaletteChoices = starterPalettes();
export const starterGuideColor = { r: 126, g: 192, b: 208, a: 144 };

export function isStarterDimension(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_DIMENSION;
}

/** One-pixel guides share the same integer geometry in the wizard and in the document. */
export function starterGuideRects(art: StarterArt, width: number, height: number): Rect[] {
  const left = art === "tile" ? 0 : Math.floor(width / 8);
  const top = art === "tile" ? 0 : Math.floor(height / (art === "button" ? 4 : 8));
  const innerWidth = width - 2 * left;
  const innerHeight = height - 2 * top;
  const edges = [
    { x: left, y: top, width: innerWidth, height: 1 },
    { x: left, y: height - top - 1, width: innerWidth, height: 1 },
    { x: left, y: top, width: 1, height: innerHeight },
    { x: width - left - 1, y: top, width: 1, height: innerHeight },
  ];
  if (art === "tile" || art === "button") return edges;
  return [
    ...edges,
    { x: Math.floor(width / 2), y: top, width: 1, height: innerHeight },
    {
      x: left,
      y: Math.floor((height * (art === "character" ? 3 : 2)) / 4),
      width: innerWidth,
      height: 1,
    },
  ];
}

export function createStarterProject(options: WizardOptions): Project {
  const { width, height } = options;
  if (!isStarterDimension(width) || !isStarterDimension(height))
    throw new RangeError(`Use whole dimensions from 1 to ${MAX_DIMENSION}.`);
  const template = starterTemplates.find(({ id }) => id === options.template);
  if (
    !template ||
    (template.id !== "empty" && (width !== template.width || height !== template.height))
  )
    throw new RangeError("Choose the matching size for this template.");
  const palette = starterPaletteChoices.find(({ id }) => id === options.paletteId);
  if (!palette) throw new Error("Choose a starter palette.");

  const name = options.name.trim();
  const project = createProject({ name, palettes: [palette] });
  const artwork = createLayer({ name: "Artwork" });
  const layers = [artwork];
  const cels = [
    {
      layerId: artwork.id,
      frameIndex: 0,
      x: 0,
      y: 0,
      buffer: serializeBuffer(createRgbaBuffer(width, height)),
    },
  ];
  if (options.guides) {
    const guide = createLayer({ name: "Guides", isGuide: true });
    const buffer = createRgbaBuffer(width, height);
    for (const rect of starterGuideRects(template.art, width, height))
      fillRect(buffer, rect, starterGuideColor);
    layers.push(guide);
    cels.push({ layerId: guide.id, frameIndex: 0, x: 0, y: 0, buffer: serializeBuffer(buffer) });
  }
  const sprite = createSprite({ name, width, height, paletteId: palette.id, layers });
  const history = new History(project, { maxEntries: 0 });
  history.execute({
    type: "AddSprite",
    params: { sprite: { ...sprite, cels } },
  });
  if (options.animationPreset) {
    if (options.kind !== "animation") throw new Error("Choose New animation to use a preset.");
    const preset = buildAnimationQuickStart(
      project,
      {
        spriteId: sprite.id,
        layerId: artwork.id,
        frameIndex: 0,
      },
      options.animationPreset,
      options.walkFrames,
    );
    history.execute(preset.command);
  }
  return project;
}
