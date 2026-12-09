import { strFromU8 } from "fflate";
import { expect, test } from "vitest";
import { History, type Patch } from "./commands/index.js";
import { decodeNative, decodePng, encodeNative, exportPng } from "./formats/index.js";
import { type AuditEntry, AuditTrail, exportAuditReplay, exportMakingOf } from "./index.js";
import { createLayer, createProject, createRgbaBuffer, createSprite } from "./model/factories.js";
import type { Project } from "./model/schemas.js";
import { deserializeProject, serializeProject } from "./model/serialization.js";

const timestamp = "2026-12-09T01:02:03.000Z";
const target = { spriteId: "sprite", layerId: "layer", frameIndex: 0 };
const color = { r: 12, g: 86, b: 192, a: 173 };

function canvas(width = 2, height = 1): Project {
  return createProject({
    id: "project",
    name: "Audit example",
    createdAt: timestamp,
    artBrief: { subject: "Courier", ditheringAllowed: false },
    palettes: [{ id: "palette", name: "Ink", colors: [color] }],
    sprites: [
      createSprite({
        id: "sprite",
        width,
        height,
        paletteId: "palette",
        layers: [createLayer({ id: "layer", name: "Ink" })],
        cels: [
          { layerId: "layer", frameIndex: 0, x: 0, y: 0, buffer: createRgbaBuffer(width, height) },
        ],
      }),
    ],
  });
}

function workedProject() {
  const project = canvas();
  const trail = new AuditTrail(project);
  const history = new History(project);
  const meta: AuditEntry = {
    revision: 1,
    timestamp,
    origin: "ai:painter",
    label: "Block out",
    rationale: "Keep the silhouette distinct",
  };
  trail.append(
    project,
    history.execute({ type: "SetPixels", params: { target, pixels: [{ x: 0, y: 0, color }] } }),
    meta,
  );
  trail.append(
    project,
    history.execute({
      type: "RenameLayer",
      params: { spriteId: "sprite", layerId: "layer", name: "Shade" },
    }),
    { revision: 2, timestamp, origin: "user", label: "Rename layer" },
  );
  return { project, trail, meta };
}

test("retains deterministic Patch1 history across native and snapshot reopen", () => {
  const { project, trail, meta } = workedProject();
  expect(trail.data).toEqual(workedProject().trail.data);
  expect(trail.entries).toEqual([
    meta,
    { revision: 2, timestamp, origin: "user", label: "Rename layer" },
  ]);
  expect(project.audit).toBeUndefined();
  const saved = { ...project, audit: trail.data };
  const native = encodeNative(saved);
  expect(native).toEqual(encodeNative(saved));
  for (const restored of [decodeNative(native), deserializeProject(serializeProject(saved))]) {
    const reopened = new AuditTrail(restored);
    expect(reopened.entries).toEqual(trail.entries);
    expect(reopened.lastRevision).toBe(2);
    expect(serializeProject(reopened.projectAt(0))).toBe(serializeProject(canvas()));
    expect(reopened.projectAt(1).sprites[0]?.layers[0]?.name).toBe("Ink");
    expect(serializeProject(reopened.projectAt(2))).toBe(serializeProject(project));
    reopened.projectAt(1).sprites[0]?.cels[0]?.buffer.data.fill(255);
    expect(reopened.projectAt(1).sprites[0]?.cels[0]?.buffer.data[0]).toBe(12);
  }
});

test("refuses a saved audit from a document with different unchanged bytes", () => {
  const { project, trail } = workedProject();
  const restored = decodeNative(encodeNative({ ...project, audit: trail.data }));
  const bytes = restored.sprites[0]?.cels[0]?.buffer.data;
  if (!bytes) throw new Error("Missing test cel");
  bytes[4] = 99;
  expect(() => new AuditTrail(restored)).toThrow(/audit/i);
});

test("refuses an audit that reverses to the baseline but fails exact forward replay", () => {
  const project = canvas();
  const trail = new AuditTrail(project);
  const history = new History(project);
  trail.append(
    project,
    history.execute({ type: "SetArtBrief", params: { brief: { subject: "Market" } } }),
    { revision: 1, timestamp, origin: "ai:painter", label: "Update brief" },
  );
  const audit = trail.data;
  const entry = audit?.entries[0];
  if (!entry?.patch) throw new Error("Expected saved delta");
  const patch: Patch = JSON.parse(entry.patch);
  const change = patch.changes[0];
  if (change?.kind !== "value") throw new Error("Expected art brief value change");
  // Snapshot validation trims this whitespace in reverse, leaving the baseline hash valid.
  change.before = { subject: "  Courier  ", ditheringAllowed: false };
  entry.patch = JSON.stringify(patch);
  expect(() => new AuditTrail({ ...project, audit })).toThrow(/audit/i);
});

test("moves the baseline one revision and rolls metadata after 128 small changes", () => {
  const project = canvas();
  const trail = new AuditTrail(project);
  const history = new History(project);
  for (let revision = 1; revision <= 130; revision++) {
    trail.append(
      project,
      history.execute({
        type: "SetPixels",
        params: { target, pixels: [{ x: 0, y: 0, color: { ...color, r: revision } }] },
      }),
      { revision, timestamp, origin: "ai:painter", label: `Paint ${revision}` },
    );
  }
  expect(trail.entries.map(({ revision }) => revision)).toEqual(
    Array.from({ length: 128 }, (_, index) => index + 3),
  );
  expect(trail.baseRevision).toBe(2);
  expect(trail.projectAt(2).sprites[0]?.cels[0]?.buffer.data[0]).toBe(2);
  const reopened = new AuditTrail(decodeNative(encodeNative({ ...project, audit: trail.data })));
  expect(reopened.entries).toEqual(trail.entries);
  expect(reopened.projectAt(3).sprites[0]?.cels[0]?.buffer.data[0]).toBe(3);
  expect(serializeProject(reopened.projectAt(130))).toBe(serializeProject(project));
});

test("evicts the oldest delta but keeps its metadata when two deltas exceed the byte budget", () => {
  const project = canvas(80, 72);
  const trail = new AuditTrail(project);
  const history = new History(project);
  for (let revision = 1; revision <= 2; revision++) {
    trail.append(
      project,
      history.execute({
        type: "FloodFill",
        params: { target, seed: { x: 0, y: 0 }, color: { ...color, r: revision } },
      }),
      { revision, timestamp, origin: "ai:painter", label: `Fill ${revision}` },
    );
  }
  expect(trail.baseRevision).toBe(1);
  expect(trail.entries.map(({ label }) => label)).toEqual(["Fill 1", "Fill 2"]);
  const reopened = new AuditTrail({ ...project, audit: trail.data });
  expect(reopened.projectAt(1).sprites[0]?.cels[0]?.buffer.data[0]).toBe(1);
  expect(serializeProject(reopened.projectAt(2))).toBe(serializeProject(project));
});

test("rolls an oversized patch into a new replay base without losing the current revision", () => {
  const project = canvas(128, 128);
  const trail = new AuditTrail(project);
  const history = new History(project);
  trail.append(
    project,
    history.execute({ type: "SetPixels", params: { target, pixels: [{ x: 0, y: 0, color }] } }),
    {
      revision: 1,
      timestamp,
      origin: "ai:painter",
      label: "First mark",
      rationale: "Test silhouette",
    },
  );
  trail.append(
    project,
    history.execute({ type: "FloodFill", params: { target, seed: { x: 1, y: 0 }, color } }),
    { revision: 2, timestamp, origin: "ai:painter", label: "Fill canvas" },
  );
  expect(trail.truncated).toBe(true);
  expect(trail.baseRevision).toBe(2);
  expect(trail.entries.map(({ label }) => label)).toEqual(["First mark", "Fill canvas"]);
  expect(() => trail.projectAt(1)).toThrow(/revision/i);
  const reopened = new AuditTrail(decodeNative(encodeNative({ ...project, audit: trail.data })));
  expect(reopened.entries).toEqual(trail.entries);
  reopened.append(
    project,
    history.execute({
      type: "SetPixels",
      params: { target, pixels: [{ x: 0, y: 0, color: { r: 0, g: 0, b: 0, a: 0 } }] },
    }),
    { revision: 3, timestamp, origin: "user", label: "Clear first pixel" },
  );
  expect(reopened.baseRevision).toBe(2);
  expect(reopened.lastRevision).toBe(3);
  expect(reopened.projectAt(2).sprites[0]?.cels[0]?.buffer.data[0]).toBe(12);
  expect(serializeProject(reopened.projectAt(3))).toBe(serializeProject(project));
  const files = exportMakingOf({ ...project, audit: reopened.data });
  expect(files.some(({ filename }) => filename === "stage-1.png")).toBe(false);
  expect(strFromU8(files[0]?.data as Uint8Array)).toContain("Test silhouette");
});

test("preserves native Save when a valid document leaves less than one patch of manifest space", () => {
  const project = canvas(40, 40);
  for (let index = 0; index < 20; index++) {
    project.palettes.push({
      id: `palette-${index}`,
      name: "Palette",
      colors: Array.from({ length: 256 }, () => ({ ...color, name: "漢".repeat(256) })),
    });
  }
  const trail = new AuditTrail(project);
  const history = new History(project);
  trail.append(
    project,
    history.execute({ type: "FloodFill", params: { target, seed: { x: 0, y: 0 }, color } }),
    { revision: 1, timestamp, origin: "ai:painter", label: "Fill canvas" },
  );
  expect(trail.truncated).toBe(false);
  const restored = decodeNative(encodeNative({ ...project, audit: trail.data }));
  const reopened = new AuditTrail(restored);
  expect(reopened.truncated).toBe(true);
  expect(reopened.baseRevision).toBe(1);
  expect(reopened.entries).toEqual(trail.entries);
  expect(serializeProject(reopened.projectAt(1))).toBe(serializeProject(project));
});

test("keeps commit metadata out of Patch1 even when a native attachment is present", () => {
  const { project, trail } = workedProject();
  const restored = { ...project, audit: trail.data };
  const history = new History(restored);
  const patch = history.execute({
    type: "RenameLayer",
    params: { spriteId: "sprite", layerId: "layer", name: "Outline" },
  });
  expect(JSON.stringify(patch)).not.toContain('"audit"');
  expect(restored.audit).toBeUndefined();
  history.undo();
  expect(serializeProject(restored)).toBe(serializeProject(project));
});

test("replay ends on the exact exported art and making-of links real stage PNGs", () => {
  const { project, trail } = workedProject();
  const options = { spriteId: "sprite", format: "sequence" } as const;
  const sequence = exportAuditReplay(trail, options);
  expect(sequence).toEqual(exportAuditReplay(trail, options));
  const first = sequence[0];
  const last = sequence.at(-1);
  if (!first || !last) throw new Error("Expected replay PNGs");
  expect(Array.from(decodePng(first.data).data)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  expect(last.data).toEqual(exportPng(project, "sprite", { frames: [0] }));
  expect(Array.from(decodePng(last.data).data)).toEqual([12, 86, 192, 173, 0, 0, 0, 0]);
  const gif = exportAuditReplay(trail, { spriteId: "sprite", format: "gif", speed: 2 });
  expect(gif).toHaveLength(1);
  expect(gif[0]?.mime).toBe("image/gif");
  expect(gif[0]?.data.slice(0, 6)).toEqual(new Uint8Array([71, 73, 70, 56, 57, 97]));

  const files = exportMakingOf({ ...project, audit: trail.data });
  const markdown = files.find((file) => file.filename === "making-of.md");
  if (!markdown) throw new Error("Expected making-of Markdown");
  const text = strFromU8(markdown.data);
  expect(text).toContain("Courier");
  expect(text).toContain("#0c56c0ad");
  expect(text).toContain("Keep the silhouette distinct");
  const linked = [...text.matchAll(/\]\(([^)]+\.png)\)/g)].map((match) => match[1]);
  expect(linked).toHaveLength(2);
  for (const filename of linked)
    expect(files.find((file) => file.filename === filename)?.data).toEqual(last.data);
});

test("making-of prefers explicit stages and renders each recorded sprite and frame", () => {
  const project = canvas();
  project.sprites.push(
    createSprite({
      id: "detail",
      name: "Detail",
      width: 1,
      height: 1,
      paletteId: "palette",
      layers: [createLayer({ id: "detail-layer" })],
      frames: [
        { index: 0, durationMs: 100 },
        { index: 1, durationMs: 100 },
      ],
      cels: [
        { layerId: "detail-layer", frameIndex: 1, x: 0, y: 0, buffer: createRgbaBuffer(1, 1) },
      ],
    }),
  );
  const trail = new AuditTrail(project);
  const history = new History(project);
  const meta = { timestamp, origin: "ai:painter" } as const;
  trail.append(
    project,
    history.execute({ type: "SetPixels", params: { target, pixels: [{ x: 0, y: 0, color }] } }),
    { ...meta, revision: 1, label: "Blocking", rationale: "Keep the opening pose" },
  );
  trail.append(
    project,
    history.execute({
      type: "SetPixels",
      params: {
        target: { spriteId: "detail", layerId: "detail-layer", frameIndex: 1 },
        pixels: [{ x: 0, y: 0, color: { r: 255, g: 0, b: 0, a: 255 } }],
      },
    }),
    { ...meta, revision: 2, label: "Paint detail", spriteId: "detail", frame: 1 },
  );
  trail.annotateStage("   Detail pose   ", "Use a bright red highlight.");
  trail.append(
    project,
    history.execute({
      type: "RenameLayer",
      params: { spriteId: "sprite", layerId: "layer", name: "Outline" },
    }),
    { ...meta, revision: 3, label: "Rename layer", spriteId: "missing", frame: 1 },
  );
  trail.annotateStage("Outline pass");

  const restored = decodeNative(encodeNative({ ...project, audit: trail.data }));
  const reopened = new AuditTrail(restored);
  expect(reopened.lastRevision).toBe(3);
  expect(reopened.entries[1]).toMatchObject({
    label: "Paint detail",
    stage: "Detail pose",
    summary: "Use a bright red highlight.",
    spriteId: "detail",
    frame: 1,
  });
  const files = exportMakingOf(restored);
  expect(files.some(({ filename }) => filename === "stage-1.png")).toBe(false);
  expect(files.find(({ filename }) => filename === "stage-2.png")?.data).toEqual(
    exportPng(project, "detail", { frames: [1] }),
  );
  expect(files.find(({ filename }) => filename === "stage-3.png")?.data).toEqual(
    exportPng(project, "sprite", { frames: [0] }),
  );
  const text = strFromU8(files[0]?.data as Uint8Array);
  expect(text).toContain("Detail pose");
  expect(text).toContain("Use a bright red highlight.");
  expect(text).toContain("Keep the opening pose");
});
