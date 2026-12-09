/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixture records. */
import { expect, test } from "vitest";
import { buildVariant } from "./ai-variants.js";
import {
  applyPatch,
  createCommand,
  deserializeCommand,
  History,
  invertPatch,
  serializeCommand,
} from "./commands/index.js";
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
  createTag,
} from "./model/factories.js";
import { createReferenceAsset, type RefImage } from "./model/reference.js";
import { deserializeProject, serializeProject } from "./model/serialization.js";

const date = "2026-12-09T00:00:00.000Z";
const red = { r: 255, g: 0, b: 0, a: 255 };
const { assetId, asset } = createReferenceAsset(Uint8Array.of(44), "image/png");
const reference: RefImage = {
  id: "photo",
  name: "Photo",
  assetId,
  sourceInfo: { width: 2, height: 1, mime: asset.mime, hash: assetId },
  x: -2,
  y: 1,
  scale: 0.5,
  rotation: 90,
  flipH: true,
  flipV: false,
  opacity: 60,
  placement: "side",
  locked: false,
  visible: false,
};

function fixture() {
  const owner = createCel({
    layerId: "ink",
    frameIndex: 0,
    x: -1,
    buffer: createRgbaBuffer(2, 1, Uint8ClampedArray.of(31, 22, 13, 0, 1, 2, 3, 255)),
  });
  return createProject({
    id: "project",
    name: "Original project",
    createdAt: date,
    palettes: [createPalette({ id: "palette" })],
    styleBibles: [{ id: "style", name: "Style", palette: [red] }],
    assets: { [assetId]: asset },
    artBrief: { subject: "Courier" },
    sprites: [
      createSprite({
        id: "source",
        name: "Courier",
        width: 4,
        height: 3,
        paletteId: "palette",
        styleBibleId: "style",
        layers: [
          createLayer({ id: "group", type: "group" }),
          createLayer({ id: "ink", parentId: "group" }),
          createLayer({ id: "link" }),
          createLayer({ id: "tiles", type: "tilemap" }),
        ],
        frames: [createFrame({ durationMs: 225 }), createFrame({ index: 1, durationMs: 80 })],
        tags: [createTag({ name: "Run", from: 0, to: 1, direction: "pingpong", repeat: 2 })],
        cels: [createLinkedCel(owner, { layerId: "link", frameIndex: 1, x: 2, y: 1 }), owner],
        tilemaps: [
          {
            layerId: "tiles",
            tileWidth: 1,
            tileHeight: 1,
            columns: 2,
            rows: 1,
            tiles: [createRgbaBuffer(1, 1, Uint8ClampedArray.of(8, 9, 10, 11))],
            cells: [null, { tileIndex: 0, rotate90: true, flipX: true, flipY: false }],
          },
        ],
        references: [reference],
      }),
      createSprite({
        id: "other",
        width: 1,
        height: 1,
        paletteId: "palette",
        layers: [createLayer({ id: "other-layer" })],
      }),
    ],
  });
}

function restore(snapshot: string) {
  return { type: "RestoreProject", params: { snapshot } };
}

const promote = { type: "PromoteVariant", params: { sourceId: "source", variantId: "variant" } };

test("RestoreProject installs the exact same-ID snapshot and removes absent optional data in one Undo", () => {
  const project = fixture();
  const original = serializeProject(project);
  const lean = cloneProject(project);
  lean.name = "Checkpoint";
  delete lean.artBrief;
  delete lean.assets;
  delete lean.styleBibles;
  delete lean.sprites[0]!.references;
  delete lean.sprites[0]!.styleBibleId;
  delete lean.sprites[0]!.tilemaps;
  const checkpoint = serializeProject(lean);
  const history = new History(project);
  const command = deserializeCommand(serializeCommand(createCommand(restore(checkpoint))));
  const patch = history.execute(command);
  expect(patch).toMatchObject({ version: 1, projectId: "project" });
  expect(patch.changes.length).toBeGreaterThan(0);
  expect(serializeProject(project)).toBe(checkpoint);
  for (const key of ["assets", "artBrief", "styleBibles"]) expect(project).not.toHaveProperty(key);
  for (const key of ["tilemaps", "references", "styleBibleId"])
    expect(project.sprites[0]).not.toHaveProperty(key);
  const replica = deserializeProject(original);
  applyPatch(replica, patch);
  expect(serializeProject(replica)).toBe(checkpoint);
  expect(history.undoCount).toBe(1);
  history.undo();
  expect(serializeProject(project)).toBe(original);
  history.redo();
  expect(serializeProject(project)).toBe(checkpoint);
});

test("RestoreProject rejects invalid or foreign snapshots before altering History", () => {
  const project = fixture();
  const original = serializeProject(project);
  const history = new History(project);
  const foreign = cloneProject(project);
  foreign.id = "foreign";
  expect(() => history.execute(restore(serializeProject(foreign)))).toThrow(/project.*id/i);
  expect(() => history.execute(restore("{}"))).toThrow();
  expect(() =>
    createCommand({ ...restore(original), params: { snapshot: original, extra: true } }),
  ).toThrow();
  expect(serializeProject(project)).toBe(original);
  expect(history.undoCount).toBe(0);
});

test("restoring cannot change current locked linked art or locked reference metadata", () => {
  const project = fixture();
  const desired = cloneProject(project);
  desired.sprites[0]!.cels[1]!.buffer.data[0] = 120;
  project.sprites[0]!.layers[0]!.locked = true;
  const history = new History(project);
  expect(() => history.execute(restore(serializeProject(desired)))).toThrow(/locked/i);
  project.sprites[0]!.layers[0]!.locked = false;
  project.sprites[0]!.references![0]!.locked = true;
  const sameArt = cloneProject(project);
  sameArt.sprites[0]!.references![0]!.x = 9;
  const before = serializeProject(project);
  expect(() => history.execute(restore(serializeProject(sameArt)))).toThrow(/locked reference/i);
  expect(serializeProject(project)).toBe(before);
  expect(history.undoCount).toBe(0);
});

test("a snapshot cannot replace a locked reference after a provisional unlock in the same batch", () => {
  const project = fixture();
  project.sprites[0]!.references![0]!.locked = true;
  const before = serializeProject(project);
  const unlocked = cloneProject(project);
  unlocked.sprites[0]!.references![0]!.locked = false;
  unlocked.sprites[0]!.references![0]!.x = 9;
  const history = new History(project);
  expect(() =>
    history.execute({
      type: "Batch",
      params: {
        commands: [
          {
            type: "LockReference",
            params: { spriteId: "source", referenceId: "photo", locked: false },
          },
          restore(serializeProject(unlocked)),
        ],
      },
    }),
  ).toThrow(/locked reference/i);
  expect(serializeProject(project)).toBe(before);
  expect(history.undoCount).toBe(0);
});

test("buildVariant copies a linked animation, tile grid and references with new IDs and owned bytes", () => {
  const project = fixture();
  const original = serializeProject(project);
  const command = buildVariant(project, "source", "variant", "Concept B");
  expect(buildVariant(project, "source", "variant", "Concept B")).toEqual(command);
  expect(serializeProject(project)).toBe(original);
  const history = new History(project);
  history.execute(deserializeCommand(serializeCommand(command)));
  const [source, other, variant] = project.sprites;
  expect(variant).toMatchObject({
    id: "variant",
    name: "Concept B",
    paletteId: "palette",
    styleBibleId: "style",
  });
  expect(variant!.frames.map(({ durationMs }) => durationMs)).toEqual([225, 80]);
  expect(variant!.tags).toEqual([
    { name: "Run", from: 0, to: 1, direction: "pingpong", repeat: 2 },
  ]);
  const [group, ink, link, tiles] = variant!.layers;
  const [linked, owner] = variant!.cels;
  expect(ink!.parentId).toBe(group!.id);
  expect(linked).toMatchObject({
    layerId: link!.id,
    frameIndex: 1,
    x: 2,
    y: 1,
    linkedTo: { layerId: ink!.id, frameIndex: 0 },
  });
  expect(linked!.buffer).toBe(owner!.buffer);
  expect(owner!.buffer.data).not.toBe(source!.cels[1]!.buffer.data);
  expect([...owner!.buffer.data]).toEqual([31, 22, 13, 0, 1, 2, 3, 255]);
  const map = variant!.tilemaps![0]!;
  expect(map).toMatchObject({
    layerId: tiles!.id,
    cells: [null, { tileIndex: 0, rotate90: true, flipX: true, flipY: false }],
  });
  expect(map.tiles[0]!.data).not.toBe(source!.tilemaps![0]!.tiles[0]!.data);
  expect([...map.tiles[0]!.data]).toEqual([8, 9, 10, 11]);
  const photo = variant!.references![0]!;
  expect(photo.id).not.toBe(reference.id);
  expect({ ...photo, id: reference.id }).toEqual(reference);
  const ids = project.sprites.flatMap(({ id, layers, references }) => [
    id,
    ...layers.map(({ id }) => id),
    ...(references ?? []).map(({ id }) => id),
  ]);
  expect(new Set(ids).size).toBe(ids.length);
  expect(other!.id).toBe("other");
  expect(history.undoCount).toBe(1);
  history.undo();
  expect(serializeProject(project)).toBe(original);
});

test("variant creation rejects IDs already used by any kind of document entity", () => {
  const project = fixture();
  for (const id of ["project", "palette", "style", "source", "ink", "photo"])
    expect(() => buildVariant(project, "source", id, "Variant")).toThrow(/id/i);
  expect(() => buildVariant(project, "missing", "variant", "Variant")).toThrow(/sprite/i);
});

test("variant creation from a locked group is undoable without unlocking the original artwork", () => {
  const project = fixture();
  project.sprites[0]!.layers[0]!.locked = true;
  const history = new History(project);
  const original = serializeProject(project);
  history.execute(buildVariant(project, "source", "variant", "Concept B"));
  expect(project.sprites[0]!.layers[0]!.locked).toBe(true);
  expect(project.sprites[2]!.layers[0]!.locked).toBe(false);
  history.undo();
  expect(serializeProject(project)).toBe(original);
});

test("PromoteVariant installs independent variant content at the original identity and undoes exactly", () => {
  const project = fixture();
  const history = new History(project);
  history.execute(buildVariant(project, "source", "variant", "Concept B"));
  const variantInk = project.sprites[2]!.layers[1]!.id;
  history.execute({
    type: "SetPixels",
    params: {
      target: { spriteId: "variant", layerId: variantInk, frameIndex: 0 },
      pixels: [{ x: 0, y: 0, color: red }],
    },
  });
  const before = serializeProject(project);
  const patch = history.execute(deserializeCommand(serializeCommand(createCommand(promote))));
  const [source, other, variant] = project.sprites;
  expect([source!.id, source!.name, other!.id, variant!.id, variant!.name]).toEqual([
    "source",
    "Courier",
    "other",
    "variant",
    "Concept B",
  ]);
  expect(source!.layers[1]!.id).not.toBe(variantInk);
  expect(source!.tilemaps![0]!.layerId).toBe(source!.layers[3]!.id);
  expect(source!.references![0]!.id).not.toBe(variant!.references![0]!.id);
  expect(source!.cels[0]!.linkedTo?.layerId).toBe(source!.layers[1]!.id);
  expect(source!.cels[0]!.buffer).toBe(source!.cels[1]!.buffer);
  expect(source!.cels[1]!.buffer.data).not.toBe(variant!.cels[1]!.buffer.data);
  expect([...source!.cels[1]!.buffer.data]).toEqual([255, 0, 0, 255, 1, 2, 3, 255]);
  expect([other, variant]).toEqual(deserializeProject(before).sprites.slice(1));
  expect(patch.version).toBe(1);
  const after = serializeProject(project);
  history.undo();
  expect(serializeProject(project)).toBe(before);
  history.redo();
  expect(serializeProject(project)).toBe(after);
});

test("PromoteVariant rejects an invalid target pair or protected source", () => {
  const project = fixture();
  const history = new History(project);
  history.execute(buildVariant(project, "source", "variant", "Concept B"));
  expect(() =>
    history.execute({ ...promote, params: { sourceId: "source", variantId: "source" } }),
  ).toThrow(/distinct|different/i);
  expect(() =>
    history.execute({ ...promote, params: { sourceId: "source", variantId: "missing" } }),
  ).toThrow(/sprite|variant/i);
  project.sprites[0]!.layers[0]!.locked = true;
  expect(() => history.execute(promote)).toThrow(/locked layer/i);
  project.sprites[0]!.layers[0]!.locked = false;
  project.sprites[0]!.references![0]!.locked = true;
  const locked = serializeProject(project);
  expect(() => history.execute(promote)).toThrow(/locked reference/i);
  expect(serializeProject(project)).toBe(locked);
  expect(history.undoCount).toBe(1);
});

test("promotion only reclaims assets discarded by the replacement and unused by other sprites", () => {
  const project = fixture();
  const history = new History(project);
  history.execute(buildVariant(project, "source", "variant", "Concept B"));
  history.execute({
    type: "RemoveReference",
    params: { spriteId: "variant", referenceId: project.sprites[2]!.references![0]!.id },
  });
  expect(project.assets?.[assetId]).toBeDefined();
  const unused = createReferenceAsset(Uint8Array.of(55), "image/png");
  project.assets![unused.assetId] = unused.asset;
  const before = serializeProject(project);
  history.execute(promote);
  expect(project.sprites[0]!.references).toBeUndefined();
  expect(Object.keys(project.assets ?? {})).toEqual([unused.assetId]);
  history.undo();
  expect(serializeProject(project)).toBe(before);
});

test("raw restore and promotion reject unretainable Undo, including a nested batch", () => {
  const project = fixture();
  new History(project).execute(buildVariant(project, "source", "variant", "Concept B"));
  const original = serializeProject(project);
  const history = new History(project, { maxEntries: 0 });
  const commands = [restore(original.replace("Original project", "Changed project")), promote];
  for (const command of commands) {
    expect(() => history.execute(command)).toThrow(/Undo history limit/i);
    expect(() =>
      history.execute({
        type: "Batch",
        params: { commands: [{ type: "Batch", params: { commands: [command] } }] },
      }),
    ).toThrow(/Undo history limit/i);
  }
  expect(serializeProject(project)).toBe(original);
  expect(history.undoCount).toBe(0);
});

test("raw replacement commands cannot bypass Undo through direct apply", () => {
  const project = fixture();
  new History(project).execute(buildVariant(project, "source", "variant", "Concept B"));
  const before = serializeProject(project);
  for (const descriptor of [
    restore(before.replace("Original project", "Changed project")),
    promote,
  ]) {
    expect(() => createCommand(descriptor).apply(project)).toThrow(/requires? History/i);
    expect(() =>
      createCommand({ type: "Batch", params: { commands: [descriptor] } }).apply(project),
    ).toThrow(/requires? History/i);
  }
  expect(serializeProject(project)).toBe(before);
});

test("a trusted exact checkpoint reverts stage-added locks and replays through Patch1, Undo, and Redo", () => {
  const project = fixture();
  const baseline = serializeProject(project);
  const history = new History(project);
  history.execute({
    type: "SetPixels",
    params: {
      target: { spriteId: "source", layerId: "ink", frameIndex: 0 },
      pixels: [{ x: 0, y: 0, color: red }],
    },
  });
  history.execute({
    type: "SetLayerProperties",
    params: { spriteId: "source", layerId: "group", locked: true },
  });
  history.execute({
    type: "SetReferenceOpacity",
    params: { spriteId: "source", referenceId: "photo", opacity: 20 },
  });
  history.execute({
    type: "LockReference",
    params: { spriteId: "source", referenceId: "photo", locked: true },
  });
  const current = serializeProject(project);
  expect(() => history.execute(restore(baseline))).toThrow(/locked/i);
  const patch = history.execute({
    type: "RestoreProject",
    params: { snapshot: baseline, stageRevert: true },
  });
  expect(patch.version).toBe(1);
  expect(history.undoCount).toBe(5);
  expect(serializeProject(project)).toBe(baseline);
  const remote = deserializeProject(current);
  const wire = JSON.parse(JSON.stringify(patch));
  const stale = deserializeProject(current);
  new History(stale).execute({
    type: "SetSpriteProperties",
    params: { spriteId: "other", name: "Manual edit" },
  });
  const staleSnapshot = serializeProject(stale);
  expect(() => applyPatch(stale, wire, { allowStageRevert: true })).toThrow(/old-value conflict/i);
  expect(serializeProject(stale)).toBe(staleSnapshot);
  expect(() => applyPatch(remote, wire)).toThrow(/trusted/i);
  expect(serializeProject(remote)).toBe(current);
  applyPatch(remote, invertPatch(invertPatch(wire)), { allowStageRevert: true });
  expect(serializeProject(remote)).toBe(baseline);
  applyPatch(remote, history.undo(), { allowStageRevert: true });
  expect(serializeProject(project)).toBe(current);
  expect(serializeProject(remote)).toBe(current);
  applyPatch(remote, history.redo(), { allowStageRevert: true });
  expect(serializeProject(project)).toBe(baseline);
  expect(serializeProject(remote)).toBe(baseline);
});

test("a trusted checkpoint still enforces locks from the pre-stage document", () => {
  const project = fixture();
  project.sprites[0]!.layers[0]!.locked = true;
  const before = serializeProject(project);
  const replacement = cloneProject(project);
  replacement.sprites[0]!.cels[1]!.buffer.data[0] = 120;
  const history = new History(project);
  expect(() =>
    history.execute({
      type: "RestoreProject",
      params: { snapshot: serializeProject(replacement), stageRevert: true },
    }),
  ).toThrow(/locked cel/i);
  expect(serializeProject(project)).toBe(before);
  expect(history.undoCount).toBe(0);
});
