/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixture records. */
import { expect, test } from "vitest";
import {
  createCel,
  createLayer,
  createLinkedCel,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import { serializeProject } from "../model/serialization.js";
import { createCommand, deserializeCommand, History, serializeCommand } from "./index.js";

function fixture() {
  const owner = createCel({
    layerId: "ink",
    frameIndex: 0,
    buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([9, 8, 7, 0])),
  });
  return createProject({
    id: "project",
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 2,
        height: 1,
        paletteId: "palette",
        layers: [createLayer({ id: "ink", locked: true }), createLayer({ id: "link" })],
        cels: [owner, createLinkedCel(owner, { layerId: "link", frameIndex: 0, x: 1 })],
      }),
    ],
  });
}

function added() {
  const project = fixture();
  const snapshot = JSON.parse(serializeProject(project)).sprites[0];
  snapshot.id = "added";
  snapshot.layers[0].id = "added-ink";
  snapshot.layers[1].id = "added-link";
  snapshot.cels[0].layerId = "added-ink";
  snapshot.cels[1].layerId = "added-link";
  snapshot.cels[1].linkedTo.layerId = "added-ink";
  // Newly added locked content cannot be removed by undo; paste creates unlocked layers.
  snapshot.layers[0].locked = false;
  return snapshot;
}

test("AddSprite appends owned linked bytes beside locked content and replays one-step history", () => {
  const project = fixture();
  const before = serializeProject(project);
  const sprite = added();
  const command = createCommand({ type: "AddSprite", params: { sprite } });
  sprite.cels[0].buffer.data = "AAAAAA==";
  const history = new History(project);
  const patch = history.execute(deserializeCommand(serializeCommand(command)));
  expect(patch.changes).toMatchObject([{ kind: "value", path: [] }]);
  expect(project.sprites.map((s) => s.id)).toEqual(["sprite", "added"]);
  expect([...project.sprites[1]!.cels[0]!.buffer.data]).toEqual([9, 8, 7, 0]);
  expect(project.sprites[1]!.cels[1]!.buffer).toBe(project.sprites[1]!.cels[0]!.buffer);
  expect(project.sprites[1]!.cels[0]!.buffer).not.toBe(project.sprites[0]!.cels[0]!.buffer);
  const after = serializeProject(project);
  expect(history.undoCount).toBe(1);
  history.undo();
  expect(serializeProject(project)).toBe(before);
  history.redo();
  expect(serializeProject(project)).toBe(after);
});

test.each(["duplicate-sprite", "duplicate-layer", "missing-palette", "broken-link", "bytes"])(
  "AddSprite rejects %s atomically",
  (kind) => {
    const project = fixture();
    const before = serializeProject(project);
    const sprite = added();
    if (kind === "duplicate-sprite") sprite.id = "sprite";
    if (kind === "duplicate-layer") sprite.layers[1].id = "ink";
    if (kind === "missing-palette") sprite.paletteId = "missing";
    if (kind === "broken-link") sprite.cels[1].linkedTo.layerId = "missing";
    if (kind === "bytes") sprite.cels[0].buffer.data = "AA==";
    expect(() => createCommand({ type: "AddSprite", params: { sprite } }).apply(project)).toThrow();
    expect(serializeProject(project)).toBe(before);
  },
);
