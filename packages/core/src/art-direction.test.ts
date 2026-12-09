import { expect, test } from "vitest";
import { History } from "./commands/index.js";
import { decodeNative, encodeNative, exportPng } from "./formats/index.js";
import {
  artBriefSchema,
  createCel,
  createFrame,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createReferenceAsset,
  createRgbaBuffer,
  createSprite,
  deserializeProject,
  serializeProject,
  styleBibleSchema,
} from "./index.js";

const dark = { r: 18, g: 20, b: 30, a: 255 };
const light = { r: 155, g: 167, b: 184, a: 255 };
const bible = {
  id: "river-style",
  name: "River sprites",
  palette: [dark, light],
  ramps: [[dark, light]],
  outlineRule: "colored",
  outlineColors: [dark],
};
const brief = {
  subject: "River courier",
  purpose: "game-character",
  canvasSize: { width: 32, height: 24 },
  colorLimit: 12,
  stylePreset: "Four-tone handheld",
  lightDirection: "top-left",
  mood: "Quiet and determined",
  outlineRule: "selective",
  shadingLevels: 4,
  ditheringAllowed: false,
  cameraAngle: "three-quarter",
  animationNeeds: "Four-frame walk",
  doNotes: "Keep the blue satchel readable",
  dontNotes: "No extra metal highlights",
};

function fixture(withAsset = false) {
  const palette = createPalette({ id: "palette" });
  const owner = createCel({
    layerId: "ink",
    frameIndex: 0,
    buffer: createRgbaBuffer(48, 48),
  });
  const { assetId, asset } = createReferenceAsset(new Uint8Array(8192), "image/png");
  return createProject({
    id: "game",
    palettes: [palette],
    ...(withAsset ? { assets: { [assetId]: asset } } : {}),
    sprites: [
      createSprite({
        id: "courier",
        width: 48,
        height: 48,
        paletteId: palette.id,
        layers: [createLayer({ id: "ink", locked: withAsset })],
        frames: [createFrame(), createFrame({ index: 1 })],
        cels: [owner, createLinkedCel(owner, { layerId: "ink", frameIndex: 1 })],
      }),
      createSprite({ id: "boat", width: 32, height: 24, paletteId: palette.id }),
    ],
  });
}

test.each([false, true])(
  "art direction is compact, undoable and persisted (assets: %s)",
  (assets) => {
    const project = fixture(assets);
    const before = serializeProject(project);
    const png = exportPng(project, "courier", { frames: [0] });
    const history = new History(project, { memoryBudgetBytes: 4096 });
    history.execute({ type: "SetArtBrief", params: { brief } });
    history.execute({ type: "SetStyleBible", params: { bible, spriteIds: ["boat", "courier"] } });
    expect(history.undoCount).toBe(2);
    expect(project.artBrief).toEqual(brief);
    expect(project.styleBibles).toEqual([bible]);
    expect(project.sprites.map(({ styleBibleId }) => styleBibleId)).toEqual([bible.id, bible.id]);
    expect(exportPng(project, "courier", { frames: [0] })).toEqual(png);
    const after = serializeProject(project);
    expect(serializeProject(deserializeProject(after))).toBe(after);
    expect(serializeProject(decodeNative(encodeNative(project)))).toBe(after);
    history.undo();
    history.undo();
    expect(serializeProject(project)).toBe(before);
    expect(Object.hasOwn(project, "artBrief")).toBe(false);
    expect(Object.hasOwn(project, "styleBibles")).toBe(false);
    history.redo();
    history.redo();
    expect(serializeProject(project)).toBe(after);
  },
);

test("a mixed transaction with a reference store retains art direction through undo and redo", () => {
  const project = fixture(true);
  const before = serializeProject(project);
  const history = new History(project);
  history.begin("Drawing plan");
  history.execute({ type: "SetArtBrief", params: { brief } });
  history.execute({
    type: "RenameLayer",
    params: { spriteId: "courier", layerId: "ink", name: "Ink" },
  });
  history.commit();
  const after = serializeProject(project);
  expect(project.artBrief).toEqual(brief);
  expect(project.sprites[0]?.layers[0]?.name).toBe("Ink");
  history.undo();
  expect(serializeProject(project)).toBe(before);
  history.redo();
  expect(serializeProject(project)).toBe(after);
});

test("brief and style schemas reject invalid fields and invalid rule declarations", () => {
  expect(artBriefSchema.safeParse({ ...brief, colorLimit: 2.5 }).success).toBe(false);
  expect(artBriefSchema.safeParse({ ...brief, canvasSize: { width: 0, height: 24 } }).success).toBe(
    false,
  );
  expect(artBriefSchema.safeParse({ ...brief, cameraAngle: "rear" }).success).toBe(false);
  expect(artBriefSchema.safeParse({ doNotes: " ", extra: true }).success).toBe(false);
  expect(styleBibleSchema.safeParse({ ...bible, ramps: [[light, dark]] }).success).toBe(false);
  expect(
    styleBibleSchema.safeParse({
      ...bible,
      ramps: [
        [dark, light],
        [dark, light],
      ],
    }).success,
  ).toBe(false);
  expect(styleBibleSchema.safeParse({ ...bible, outlineColors: [] }).success).toBe(false);
  expect(styleBibleSchema.safeParse({ ...bible, ramps: [], lightDirection: "top" }).success).toBe(
    false,
  );
  expect(styleBibleSchema.safeParse({ ...bible, clusterRules: { connectivity: 6 } }).success).toBe(
    false,
  );
});

test("unknown and duplicate style assignments do not mutate the document", () => {
  const project = fixture();
  const history = new History(project);
  const before = serializeProject(project);
  for (const spriteIds of [
    ["courier", "missing"],
    ["courier", "courier"],
  ])
    expect(() =>
      history.execute({ type: "SetStyleBible", params: { bible, spriteIds } }),
    ).toThrow();
  expect(() =>
    createProject({
      ...project,
      sprites: project.sprites.map((sprite) => ({ ...sprite, styleBibleId: bible.id })),
    }),
  ).toThrow(/style bible does not exist/i);
  expect(serializeProject(project)).toBe(before);
  expect(history.undoCount).toBe(0);
});

test("a stale brief edit cannot overwrite a changed brief, and clear is undoable", () => {
  const project = fixture();
  const history = new History(project);
  history.execute({ type: "SetArtBrief", params: { brief, expectedBrief: null } });
  expect(() =>
    history.execute({
      type: "SetArtBrief",
      params: { brief: { subject: "Boat" }, expectedBrief: null },
    }),
  ).toThrow(/brief changed/i);
  expect(project.artBrief).toEqual(brief);
  expect(history.undoCount).toBe(1);
  history.execute({ type: "SetArtBrief", params: { brief: null, expectedBrief: brief } });
  expect(project.artBrief).toBeUndefined();
  history.undo();
  expect(project.artBrief).toEqual(brief);
});

test("a brief mixed with a pixel edit cannot evict all Undo when its patch is too large", () => {
  const project = fixture();
  const history = new History(project, { memoryBudgetBytes: 4096 });
  history.execute({ type: "SetArtBrief", params: { brief } });
  const before = serializeProject(project);
  expect(() =>
    history.execute({
      type: "Batch",
      params: {
        commands: [
          { type: "SetArtBrief", params: { brief: null } },
          {
            type: "SetPixels",
            params: {
              target: { spriteId: "courier", layerId: "ink", frameIndex: 0 },
              pixels: [{ x: 5, y: 8, color: light }],
            },
          },
        ],
      },
    }),
  ).toThrow(/Undo history limit/i);
  expect(serializeProject(project)).toBe(before);
  expect(history.undoCount).toBe(1);
});
