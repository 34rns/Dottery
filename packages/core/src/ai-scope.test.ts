import { expect, test } from "vitest";
import type { AiScope } from "./ai-review.js";
import { assertAiScope } from "./ai-scope.js";
import { History, serializeBuffer } from "./commands/index.js";
import { cloneProject } from "./model/clone.js";
import {
  createCel,
  createFrame,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "./model/factories.js";
import { serializeProject } from "./model/serialization.js";

const unrestricted: AiScope = {
  readOnly: false,
  allowedLayers: null,
  protectedLayers: [],
  region: null,
};
const region = { spriteId: "sprite", x: 0, y: 0, width: 4, height: 2 };
const target = { spriteId: "sprite", layerId: "ink", frameIndex: 0 };

function fixture() {
  const owner = createCel({
    layerId: target.layerId,
    frameIndex: target.frameIndex,
    x: -1,
    y: 1,
    buffer: createRgbaBuffer(3, 2),
  });
  const sprite = createSprite({
    id: target.spriteId,
    width: 4,
    height: 3,
    paletteId: "palette",
    layers: [
      createLayer({ id: "ink" }),
      createLayer({ id: "group", type: "group" }),
      createLayer({ id: "nested", type: "group", parentId: "group" }),
      createLayer({ id: "link", parentId: "nested" }),
    ],
    frames: [createFrame(), createFrame({ index: 1 })],
    cels: [owner, createLinkedCel(owner, { layerId: "link", frameIndex: 1, x: 2, y: 0 })],
  });
  return createProject({
    id: "project",
    palettes: [createPalette({ id: "palette" })],
    sprites: [sprite],
  });
}

function pixelEdit(x: number, y: number) {
  return {
    type: "SetPixels",
    params: { target, pixels: [{ x, y, color: { r: 10, g: 0, b: 0, a: 0 } }] },
  };
}

test("the sprite-space region checks net bytes against both linked placements without changing the source", () => {
  const before = fixture();
  const unchanged = serializeProject(before);
  const command = pixelEdit(1, 0);
  command.params.pixels.push({ x: 2, y: 1, color: { r: 0, g: 0, b: 0, a: 0 } });
  const patch = new History(cloneProject(before)).execute(command);
  expect(patch.changes).toMatchObject([{ kind: "pixels", pixels: [{ index: 1 }] }]);
  expect(() => assertAiScope(before, patch, { ...unrestricted, region })).not.toThrow();
  // The owner is inside this rectangle; the linked cel on frame 1 is not.
  expect(() =>
    assertAiScope(before, patch, { ...unrestricted, region: { ...region, width: 3 } }),
  ).toThrow(/region/i);
  expect(serializeProject(before)).toBe(unchanged);
});

test("off-canvas bytes do not count as inside a sprite-space region", () => {
  const before = fixture();
  const patch = new History(cloneProject(before)).execute(pixelEdit(0, 0));
  expect(() => assertAiScope(before, patch, { ...unrestricted, region })).toThrow(/region/i);
  expect(() => assertAiScope(before, patch, unrestricted)).not.toThrow();
});

test("every linked layer must be allowed, and a protected ancestor overrides its descendant's allowance", () => {
  const before = fixture();
  const patch = new History(cloneProject(before)).execute(pixelEdit(1, 0));
  const allowedLayers = ["ink", "link"];
  expect(() => assertAiScope(before, patch, { ...unrestricted, allowedLayers })).not.toThrow();
  expect(() => assertAiScope(before, patch, { ...unrestricted, allowedLayers: ["ink"] })).toThrow(
    /layer/i,
  );
  expect(() =>
    assertAiScope(before, patch, { ...unrestricted, allowedLayers, protectedLayers: ["group"] }),
  ).toThrow(/protected/i);
});

test("read-only rejects artwork edits and a restrictive layer or region rejects structural changes", () => {
  const before = fixture();
  const history = new History(cloneProject(before));
  const pixels = history.execute(pixelEdit(1, 0));
  const structure = history.execute({ type: "MoveCel", params: { target, x: 1, y: 0 } });
  expect(() => assertAiScope(before, pixels, { ...unrestricted, readOnly: true })).toThrow(
    /read.only/i,
  );
  expect(() =>
    assertAiScope(before, structure, { ...unrestricted, protectedLayers: ["group"] }),
  ).toThrow(/structural/i);
  expect(() => assertAiScope(before, structure, { ...unrestricted, region })).toThrow(
    /structural/i,
  );
  expect(() => assertAiScope(before, structure, unrestricted)).not.toThrow();
  expect(() =>
    assertAiScope(before, { ...pixels, changes: [] }, { ...unrestricted, readOnly: true }),
  ).not.toThrow();
});

test("scope rectangles must be whole pixels inside the selected sprite", () => {
  const before = fixture();
  const patch = new History(cloneProject(before)).execute(pixelEdit(1, 0));
  for (const invalid of [
    { ...region, x: 0.5 },
    { ...region, width: 5 },
    { ...region, spriteId: "missing" },
  ])
    expect(() => assertAiScope(before, patch, { ...unrestricted, region: invalid })).toThrow(
      /region/i,
    );
});

const missing = { spriteId: "sprite", layerId: "ink", frameIndex: 1 };
const initialize = {
  type: "SetCel",
  params: { target: missing, buffer: serializeBuffer(createRgbaBuffer(4, 3)) },
};
const paint = {
  type: "SetPixels",
  params: { target: missing, pixels: [{ x: 3, y: 1, color: { r: 10, g: 0, b: 0, a: 255 } }] },
};

test.each([false, true])("sparse cel paint fits the exact region with assets=%s", (hasAssets) => {
  const before = fixture();
  if (hasAssets) before.assets = {};
  const after = cloneProject(before);
  const patch = new History(after).execute({
    type: "Batch",
    params: { commands: [initialize, paint] },
  });
  const scope = { ...unrestricted, allowedLayers: ["ink"], region };
  expect(() => assertAiScope(before, patch, scope, after)).not.toThrow();
  expect(() =>
    assertAiScope(before, patch, { ...scope, region: { ...region, width: 3 } }, after),
  ).toThrow(/region/i);
  expect(() => assertAiScope(before, patch, { ...scope, readOnly: true }, after)).toThrow(
    /read.only/i,
  );
  expect(before.sprites[0]?.cels.length).toBe(2);
});

test("sparse cel exception rejects blank additions, collateral structure, and mismatched staged data", () => {
  const before = fixture();
  const scope = { ...unrestricted, region };
  const blank = cloneProject(before);
  const blankPatch = new History(blank).execute(initialize);
  expect(() => assertAiScope(before, blankPatch, scope, blank)).toThrow(/structural/i);
  const changed = cloneProject(before);
  const patch = new History(changed).execute({
    type: "Batch",
    params: {
      commands: [
        initialize,
        paint,
        { type: "RenameLayer", params: { spriteId: "sprite", layerId: "ink", name: "Changed" } },
      ],
    },
  });
  expect(() => assertAiScope(before, patch, scope, changed)).toThrow(/structural/i);
  const good = cloneProject(before);
  new History(good).execute({ type: "Batch", params: { commands: [initialize, paint] } });
  expect(() => assertAiScope(before, patch, scope, good)).toThrow(/structural/i);
});

test("a structural sparse paint batch checks unchanged links of every edited existing owner", () => {
  const before = fixture();
  const after = cloneProject(before);
  const patch = new History(after).execute({
    type: "Batch",
    params: { commands: [initialize, paint, pixelEdit(1, 0)] },
  });
  expect(() =>
    assertAiScope(
      before,
      patch,
      { ...unrestricted, allowedLayers: ["ink", "link"], region },
      after,
    ),
  ).not.toThrow();
  expect(() =>
    assertAiScope(
      before,
      patch,
      { ...unrestricted, allowedLayers: ["ink", "link"], protectedLayers: ["group"], region },
      after,
    ),
  ).toThrow(/protected/i);
});
