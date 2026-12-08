import { expect, test } from "vitest";
import { ZodError } from "zod";
import {
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import {
  createReferenceAsset,
  DEFAULT_REFERENCE_ASSET_BYTES,
  type RefImage,
} from "../model/reference.js";
import type { Project } from "../model/schemas.js";
import { deserializeProject, serializeProject } from "../model/serialization.js";
import {
  applyPatch,
  createCommand,
  deserializeCommand,
  History,
  invertPatch,
  type Patch,
  registry,
  serializeCommand,
  type ValueChange,
} from "./index.js";

const source = {
  width: 2,
  height: 1,
  mime: "image/png",
  hash: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
} as const;
const alternate = {
  width: 1,
  height: 3,
  mime: "image/jpeg",
  hash: "a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3",
} as const;
const asset = { mime: source.mime, encoding: "base64", data: "YWJj" };
const replacement = { mime: alternate.mime, encoding: "base64", data: "MTIz" };
const target = { spriteId: "sprite", referenceId: "ref" };

function fixture(assets?: Project["assets"]) {
  return createProject({
    id: "project",
    createdAt: "2026-12-08T00:00:00.000Z",
    palettes: [createPalette({ id: "palette" })],
    sprites: ["sprite", "other"].map((id) =>
      createSprite({
        id,
        width: 4,
        height: 3,
        paletteId: "palette",
        layers: [createLayer({ id: `${id}-art` })],
      }),
    ),
    ...(assets && { assets }),
  });
}

function reference(id = "ref", sourceInfo: RefImage["sourceInfo"] = source): RefImage {
  return {
    id,
    name: "Reference",
    assetId: sourceInfo.hash,
    sourceInfo: { ...sourceInfo },
    x: 0,
    y: 0,
    scale: 1,
    rotation: 0,
    flipH: false,
    flipV: false,
    opacity: 60,
    placement: "below",
    locked: false,
    visible: true,
  };
}

const add = (id = "ref", spriteId = "sprite") => ({
  type: "AddReference",
  params: { spriteId, reference: reference(id), asset },
});
const remove = { type: "RemoveReference", params: target };
const replace = {
  type: "ReplaceReferenceAsset",
  params: { ...target, sourceInfo: alternate, asset: replacement },
};
const lock = (locked: boolean) => ({ type: "LockReference", params: { ...target, locked } });
const transform = { x: -2, y: 7, scale: 0.25, rotation: 270, flipH: true, flipV: true };
const edits = [
  { type: "SetReferenceTransform", params: { ...target, ...transform } },
  { type: "SetReferenceOpacity", params: { ...target, opacity: 0 } },
  { type: "SetReferenceVisibility", params: { ...target, visible: false } },
  { type: "ReorderReferences", params: { ...target, index: 1 } },
] as const;

test("adding and editing a reference never retain unrelated art in the Undo budget", () => {
  const project = fixture();
  const sprite = project.sprites[0];
  if (!sprite) throw new Error("Missing sprite");
  sprite.cels.push(
    createCel({ layerId: "sprite-art", frameIndex: 0, buffer: createRgbaBuffer(64, 64) }),
  );
  const baseline = serializeProject(project);
  const history = new History(project, { memoryBudgetBytes: 4096 });
  history.execute(add());
  history.execute(edits[1]);
  history.execute(remove);
  expect(history.undoCount).toBe(3);
  history.undo();
  history.undo();
  history.undo();
  expect(serializeProject(project)).toBe(baseline);
});

test("changing the known dimensions of a stored digest rejects atomically", () => {
  const project = fixture();
  const history = new History(project);
  history.execute(add());
  const before = serializeProject(project);
  expect(() =>
    history.execute({
      type: "ReplaceReferenceAsset",
      params: {
        ...target,
        sourceInfo: { ...source, width: 1, height: 2 },
      },
    }),
  ).toThrow(/dimension/i);
  expect(serializeProject(project)).toBe(before);
});

test("inline reference intake enforces the default native Save limit before hashing", () => {
  const length = Math.ceil((DEFAULT_REFERENCE_ASSET_BYTES + 1) / 3) * 4;
  const data = `${"A".repeat(length - 1)}=`;
  expect(() =>
    new History(fixture()).execute({
      type: "AddReference",
      params: {
        ...add().params,
        asset: { ...asset, data },
      },
    }),
  ).toThrow(/reference asset.*limit/i);
});

test("AddReference owns caller metadata and bytes and restores absent fields on undo", () => {
  const project = fixture();
  const before = serializeProject(project);
  const input = {
    type: "AddReference",
    params: {
      spriteId: "sprite",
      reference: { ...reference(), locked: true },
      asset: { ...asset },
    },
  };
  const command = registry.AddReference(input.params);
  const serialized = serializeCommand(command);
  expect(JSON.parse(serialized)).toEqual(input);
  input.params.reference.x = 8;
  input.params.reference.sourceInfo.width = 8;
  input.params.asset.data = replacement.data;
  const history = new History(project);
  const patch = history.execute(deserializeCommand(serialized));
  expect(project.sprites[0]?.references).toEqual([{ ...reference(), locked: true }]);
  expect(project.assets?.[source.hash]?.bytes).toEqual(Uint8Array.of(0x61, 0x62, 0x63));
  const after = serializeProject(project);
  const replay = deserializeProject(before);
  expect(command.apply(replay)).toEqual(patch);
  expect(serializeProject(replay)).toBe(after);
  history.undo();
  expect(serializeProject(project)).toBe(before);
  history.redo();
  expect(serializeProject(project)).toBe(after);
});

test("transform, opacity, visibility, and final zero-based ordering each have independent undo", () => {
  const project = fixture();
  const history = new History(project);
  history.execute(add());
  history.execute(add("next"));
  const original = serializeProject(project);
  const snapshots = [original];
  for (const edit of edits) {
    const command = registry[edit.type](edit.params);
    const serialized = serializeCommand(command);
    expect(JSON.parse(serialized)).toEqual(edit);
    history.execute(deserializeCommand(serialized));
    snapshots.push(serializeProject(project));
  }
  history.execute({
    type: "SetReferenceTransform",
    params: { ...target, placement: "side", tintMode: "posterize" },
  });
  snapshots.push(serializeProject(project));
  expect(project.sprites[0]?.references).toEqual([
    reference("next"),
    {
      ...reference(),
      ...transform,
      opacity: 0,
      visible: false,
      placement: "side",
      tintMode: "posterize",
    },
  ]);
  for (const expected of snapshots.slice(0, -1).reverse()) {
    history.undo();
    expect(serializeProject(project)).toBe(expected);
  }
  for (const expected of snapshots.slice(1)) {
    history.redo();
    expect(serializeProject(project)).toBe(expected);
  }
  expect(history.execute(edits[3]).changes).toEqual([]);
});

test("a locked target rejects edits until explicitly unlocked", () => {
  const project = fixture();
  const history = new History(project);
  history.execute(add());
  history.execute(add("next"));
  const unlocked = serializeProject(project);
  history.execute(registry.LockReference(lock(true).params));
  const locked = serializeProject(project);
  for (const command of [...edits, remove, replace]) {
    expect(() => history.execute(command)).toThrow(/locked/i);
    expect(serializeProject(project)).toBe(locked);
  }
  expect(history.undoCount).toBe(3);
  history.undo();
  expect(serializeProject(project)).toBe(unlocked);
  history.redo();
  expect(serializeProject(project)).toBe(locked);
  history.execute(lock(false));
  history.execute(edits[0]);
  expect(project.sprites[0]?.references?.[0]).toMatchObject(transform);
});

test("a digest is reused across sprites and only orphaned replaced/removed assets are reclaimed", () => {
  const spare = createReferenceAsset(Uint8Array.of(0x5b), "image/webp");
  const project = fixture({ [spare.assetId]: spare.asset });
  const history = new History(project);
  history.execute(add());
  history.execute({
    type: "AddReference",
    params: { spriteId: "other", reference: reference("shared") },
  });
  expect(Object.keys(project.assets ?? {}).sort()).toEqual([source.hash, spare.assetId].sort());
  history.execute(registry.ReplaceReferenceAsset(replace.params));
  expect(project.sprites[0]?.references).toEqual([reference("ref", alternate)]);
  expect(project.sprites[1]?.references).toEqual([reference("shared")]);
  expect(project.assets?.[source.hash]?.bytes).toEqual(Uint8Array.of(0x61, 0x62, 0x63));
  expect(project.assets?.[alternate.hash]?.bytes).toEqual(Uint8Array.of(0x31, 0x32, 0x33));
  const both = serializeProject(project);
  history.execute({ type: "ReplaceReferenceAsset", params: { ...target, sourceInfo: source } });
  expect(project.assets?.[alternate.hash]).toBeUndefined();
  history.undo();
  expect(serializeProject(project)).toBe(both);
  history.execute(registry.RemoveReference(remove.params));
  const removed = serializeProject(project);
  expect(project.sprites[0]?.references ?? []).toEqual([]);
  expect(Object.keys(project.assets ?? {}).sort()).toEqual([source.hash, spare.assetId].sort());
  history.undo();
  expect(serializeProject(project)).toBe(both);
  history.redo();
  expect(serializeProject(project)).toBe(removed);
});

test("each reference command rejects unknown parameters", () => {
  for (const { type, params } of [add(), ...edits, lock(true), remove, replace]) {
    expect(() => createCommand({ type, params })).not.toThrow();
    expect(() => createCommand({ type, params: { ...params, extra: true } })).toThrow();
  }
});

test.each([
  { type: "SetReferenceTransform", params: { ...target, x: 0.5 } },
  { type: "SetReferenceTransform", params: { ...target, scale: 0 } },
  { type: "SetReferenceTransform", params: { ...target, rotation: 45 } },
  { type: "SetReferenceOpacity", params: { ...target, opacity: 101 } },
  { type: "SetReferenceOpacity", params: { ...target, opacity: 12.5 } },
  { type: "SetReferenceVisibility", params: { ...target, visible: 1 } },
  { type: "LockReference", params: { ...target, locked: 0 } },
  { type: "AddReference", params: { ...add().params, asset: { ...asset, ignored: 0 } } },
  {
    type: "ReplaceReferenceAsset",
    params: { ...replace.params, sourceInfo: { ...alternate, height: 0 } },
  },
])("$type rejects invalid field values at parse time", (command) => {
  expect(() => createCommand(command)).toThrow(ZodError);
});

test("unknown targets, invalid order and mislabeled or corrupt bytes leave undo and redo intact", () => {
  const project = fixture();
  const history = new History(project);
  history.execute(add());
  history.execute(edits[1]);
  history.undo();
  const before = serializeProject(project);
  const sprite = project.sprites[0];
  const stored = project.assets;
  const memory = history.memoryUsageBytes;
  const extra = add("different").params;
  for (const [command, error] of [
    [add("ref", "other"), /unique/i],
    [{ ...remove, params: { ...target, spriteId: "other" } }, /reference does not exist/i],
    [{ ...remove, params: { ...target, spriteId: "unknown" } }, /sprite does not exist/i],
    [edits[3], /index/i],
    [{ ...replace, params: { ...target, sourceInfo: alternate } }, /asset does not exist/i],
    [
      { type: "AddReference", params: { ...extra, asset: { ...asset, data: "YR==" } } },
      /canonical/i,
    ],
    [{ type: "AddReference", params: { ...extra, asset: { ...asset, data: "MTIz" } } }, /hash/i],
    [
      { type: "AddReference", params: { ...extra, asset: { ...asset, mime: "image/jpeg" } } },
      /mime/i,
    ],
    [
      { ...replace, params: { ...replace.params, sourceInfo: { ...source, mime: "image/jpeg" } } },
      /mime/i,
    ],
  ] as const) {
    expect(() => history.execute(command)).toThrow(error);
    expect(serializeProject(project)).toBe(before);
  }
  expect(project.sprites[0]).toBe(sprite);
  expect(project.assets).toBe(stored);
  expect([history.undoCount, history.redoCount, history.memoryUsageBytes]).toEqual([1, 1, memory]);
});

test("a second asset insertion or deletion retains only the changed reference bytes in History", () => {
  const large = createReferenceAsset(new Uint8Array(32768), "image/png");
  const project = fixture({ [large.assetId]: large.asset });
  registry
    .AddReference({
      spriteId: "sprite",
      reference: reference("large", { ...source, hash: large.assetId }),
    })
    .apply(project);
  const history = new History(project, { memoryBudgetBytes: 8192 });
  const before = serializeProject(project);
  const patch = history.execute(add());
  expect(patch.changes).toContainEqual({
    kind: "value",
    path: ["assets", source.hash],
    before: null,
    after: asset,
  });
  expect(history.undoCount).toBe(1);
  const inserted = serializeProject(project);
  history.undo();
  expect(serializeProject(project)).toBe(before);
  history.redo();
  expect(serializeProject(project)).toBe(inserted);
  const deletion = history.execute(remove);
  expect(deletion.changes).toContainEqual({
    kind: "value",
    path: ["assets", source.hash],
    before: asset,
    after: null,
  });
  expect(history.undoCount).toBe(2);
  expect(serializeProject(project)).toBe(before);
  history.undo();
  expect(serializeProject(project)).toBe(inserted);
  history.redo();
  expect(serializeProject(project)).toBe(before);
});

test("digest-keyed Patch1 insertion and deletion detect conflicts without partially applying metadata", () => {
  const project = fixture({});
  const before = serializeProject(project);
  const nameChange: ValueChange = {
    kind: "value",
    path: ["name"],
    before: project.name,
    after: "Changed",
  };
  const patch: Patch = {
    version: 1,
    projectId: project.id,
    changes: [
      nameChange,
      { kind: "value", path: ["assets", source.hash], before: null, after: asset },
    ],
  };
  applyPatch(project, patch);
  const inserted = serializeProject(project);
  const insert = patch.changes.slice(1);
  const deletion = invertPatch({ ...patch, changes: insert });
  expect(() => applyPatch(project, { ...patch, changes: insert })).toThrow(/old-value conflict/i);
  expect(serializeProject(project)).toBe(inserted);
  applyPatch(project, invertPatch(patch));
  expect(serializeProject(project)).toBe(before);
  expect(() =>
    applyPatch(project, { ...patch, changes: [nameChange, ...deletion.changes] }),
  ).toThrow(/old-value conflict/i);
  expect(serializeProject(project)).toBe(before);
  for (const path of [["assets", "not-a-digest"], ["newField"]]) {
    expect(() =>
      applyPatch(project, {
        ...patch,
        changes: [{ kind: "value", path, before: null, after: asset }],
      }),
    ).toThrow(/existing own/i);
    expect(serializeProject(project)).toBe(before);
  }
});

test("Batch failure and transaction rollback never publish partial asset changes", () => {
  const project = fixture();
  const before = serializeProject(project);
  const history = new History(project);
  expect(() =>
    history.execute({
      type: "Batch",
      params: { commands: [add(), { ...replace, params: { ...replace.params, asset } }] },
    }),
  ).toThrow(/mime/i);
  expect(serializeProject(project)).toBe(before);
  expect(history.undoCount).toBe(0);
  history.begin("Reference change");
  history.execute(add());
  history.execute(replace);
  history.rollback();
  expect(serializeProject(project)).toBe(before);
  history.begin("Reference change");
  history.execute(add());
  history.execute(replace);
  history.commit();
  expect(history.undoCount).toBe(1);
  expect(project.sprites[0]?.references).toEqual([reference("ref", alternate)]);
  expect(Object.keys(project.assets ?? {})).toEqual([alternate.hash]);
  history.undo();
  expect(serializeProject(project)).toBe(before);
});
