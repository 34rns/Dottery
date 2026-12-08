import {
  createCel,
  createFrame,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  type Project,
  serializeProject,
} from "@dottery/core";
import { serializeBuffer } from "@dottery/core/commands";
import { expect, test, vi } from "vitest";

vi.mock("./config.js", async (original) => ({
  ...(await original<typeof import("./config.js")>()),
  MAX_SNAPSHOT_BYTES: 20000,
}));
vi.mock("@dottery/core/commands", async (original) => {
  const commands = await original<typeof import("@dottery/core/commands")>();
  return {
    ...commands,
    History: class extends commands.History {
      constructor(project: Project, options?: import("@dottery/core/commands").HistoryOptions) {
        // Exercise the real retention guard without multi-megabyte project snapshots in coverage.
        super(project, { memoryBudgetBytes: 12000, ...options });
      }
    },
  };
});
const { ProjectSession } = await import("./session.js");

function fixture() {
  return createProject({
    id: "capacity-project",
    createdAt: "2026-12-08T00:00:00.000Z",
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 16,
        height: 16,
        paletteId: "palette",
        layers: [createLayer({ id: "layer" })],
        cels: [createCel({ layerId: "layer", frameIndex: 0, buffer: createRgbaBuffer(16, 16) })],
      }),
    ],
  });
}

test("watch identifies drawing on a newly initialized blank cel as one edit", () => {
  const project = fixture();
  const sprite = project.sprites[0];
  if (!sprite) throw new Error("Missing fixture sprite");
  sprite.frames.push(createFrame({ index: 1 }));
  const session = new ProjectSession(project);
  const initial = session.snapshot().snapshot;
  const target = { spriteId: "sprite", layerId: "layer", frameIndex: 1 };
  const blank = serializeBuffer(createRgbaBuffer(16, 16));
  const color = { r: 20, g: 0, b: 0, a: 255 };
  const from = { x: 2, y: 1 };
  const to = { x: 0, y: 1 };
  const expectedPoints = [
    { x: 5, y: 0 },
    { x: 3, y: 0 },
  ];
  for (const { kind, drawing, points } of [
    {
      kind: "line",
      drawing: { type: "DrawLine", params: { from, to, color } },
      points: expectedPoints,
    },
    {
      kind: "fill",
      drawing: { type: "FloodFill", params: { seed: from, color } },
      points: [{ x: 5, y: 0 }],
    },
    {
      kind: "pixels",
      drawing: {
        type: "SetPixels",
        params: {
          pixels: [
            { ...from, color },
            { ...to, color },
          ],
        },
      },
      points: expectedPoints,
    },
  ]) {
    const result = session.apply(
      {
        type: "Batch",
        params: {
          commands: [
            { type: "SetCel", params: { target, buffer: blank, x: 3, y: -1 } },
            { ...drawing, params: { target, ...drawing.params } },
          ],
        },
      },
      "ai:painter",
      { watch: true, label: "First draw" },
    );
    expect(result.message).toMatchObject({
      type: "patch",
      patch: { version: 1, changes: [{ kind: "value" }] },
      watch: { ...target, mode: true, label: "First draw", kind, points },
      history: { undoCount: 1, undoLabel: "First draw" },
    });
    session.undo("user");
    expect(session.snapshot().snapshot).toBe(initial);
  }
});

test("an edit that would exceed resync capacity rejects before project history or revision changes", () => {
  const session = new ProjectSession(fixture());
  session.apply(
    {
      type: "SetPixels",
      params: {
        target: { spriteId: "sprite", layerId: "layer", frameIndex: 0 },
        pixels: [{ x: 0, y: 0, color: { r: 23, g: 0, b: 0, a: 255 } }],
      },
    },
    "user",
    { label: "Pixel" },
  );
  session.undo("user");
  const before = serializeProject(session.project),
    history = session.historyState(),
    revision = session.revision;
  expect(() =>
    session.apply(
      {
        type: "Batch",
        params: {
          commands: Array.from({ length: 200 }, () => ({
            type: "DuplicateFrame",
            params: { spriteId: "sprite", frameIndex: 0 },
          })),
        },
      },
      "ai:capacity",
    ),
  ).toThrow(/snapshot|capacity|transport/i);
  expect(serializeProject(session.project)).toBe(before);
  expect(session.historyState()).toEqual(history);
  expect(session.revision).toBe(revision);
  expect(() => session.snapshot()).not.toThrow();
  session.redo("user");
  expect(session.project.sprites[0]?.cels[0]?.buffer.data[0]).toBe(23);
});

test("intake that cannot be retained for Undo preserves both the project and its history", () => {
  const session = new ProjectSession(fixture());
  session.apply(
    {
      type: "SetPixels",
      params: {
        target: { spriteId: "sprite", layerId: "layer", frameIndex: 0 },
        pixels: [{ x: 0, y: 0, color: { r: 23, g: 0, b: 0, a: 255 } }],
      },
    },
    "user",
    { label: "Pixel" },
  );
  session.undo("user");
  const before = session.snapshot();
  const imported = createSprite({
    id: "imported",
    paletteId: "palette",
    width: 48,
    height: 48,
    layers: [createLayer({ id: "incoming-layer" })],
    cels: [
      createCel({ layerId: "incoming-layer", frameIndex: 0, buffer: createRgbaBuffer(48, 48) }),
    ],
  });
  const sprite = JSON.parse(
    serializeProject(
      createProject({
        palettes: session.project.palettes,
        sprites: [imported],
      }),
    ),
  ).sprites[0];
  expect(() =>
    session.apply({ type: "AddSprite", params: { sprite } }, "user", {
      label: "Adopt sprite",
      requireUndo: true,
    }),
  ).toThrow(/undo.*limit/i);
  expect(session.snapshot()).toEqual(before);
  session.redo("user");
  expect(session.project.sprites[0]?.cels[0]?.buffer.data[0]).toBe(23);
});
