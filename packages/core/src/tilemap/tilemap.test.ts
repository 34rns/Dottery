/** biome-ignore-all lint/style/noNonNullAssertion: Fixed fixtures establish referenced records. */
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { applyPatch, History, serializeBuffer } from "../commands/index.js";
import { rootPatch } from "../commands/patch.js";
import { Compositor, composite } from "../compositor/index.js";
import { decodeNative, encodeNative } from "../formats/native.js";
import { cloneProject } from "../model/clone.js";
import {
  createIndexedBuffer,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
} from "../model/factories.js";
import { projectSchema, type Tilemap } from "../model/schemas.js";
import { deserializeProject, serializeProject } from "../model/serialization.js";
import {
  deduplicateTiles,
  exportTilemap,
  renderTilemap,
  renderTileset,
  serializeTilemap,
} from "./index.js";

const ref = { tileIndex: 0, flipX: false, flipY: false, rotate90: false };
function fixture() {
  return createProject({
    id: "project",
    palettes: [
      createPalette({
        id: "palette",
        colors: [
          { r: 0, g: 0, b: 0, a: 0 },
          { r: 1, g: 2, b: 3, a: 255 },
        ],
      }),
    ],
    sprites: [
      createSprite({
        id: "sprite",
        width: 2,
        height: 1,
        paletteId: "palette",
        colorMode: "indexed",
        layers: [createLayer({ id: "tiles", type: "tilemap" })],
      }),
    ],
  });
}
function map(): Tilemap {
  return {
    layerId: "tiles",
    tileWidth: 1,
    tileHeight: 1,
    columns: 2,
    rows: 1,
    tiles: [createIndexedBuffer(1, 1, new Uint8Array([1]))],
    cells: [{ ...ref }, { ...ref }],
  };
}
function install(project = fixture()) {
  const history = new History(project);
  history.execute({
    type: "SetTilemap",
    params: { spriteId: "sprite", map: serializeTilemap(map()) },
  });
  return { project, history };
}

describe("tilemaps", () => {
  test("SetTilemap commits owned tile bytes and renders every shared instance", () => {
    const project = fixture();
    new History(project).execute({
      type: "SetTilemap",
      params: {
        spriteId: "sprite",
        map: {
          layerId: "tiles",
          tileWidth: 1,
          tileHeight: 1,
          columns: 2,
          rows: 1,
          tiles: [{ colorMode: "indexed", width: 1, height: 1, encoding: "base64", data: "AQ==" }],
          cells: [ref, ref],
        },
      },
    });
    expect([...composite(project.sprites[0]!, 0, { palette: project.palettes[0]! }).data]).toEqual([
      1, 2, 3, 255, 1, 2, 3, 255,
    ]);
    expect(createIndexedBuffer(1, 1).data[0]).toBe(0);
  });

  test("clockwise rotation precedes flips for all eight literal square goldens", () => {
    const tile = createIndexedBuffer(2, 2, new Uint8Array([1, 2, 3, 4]));
    const palette = createPalette({
      colors: Array.from({ length: 5 }, (_, r) => ({ r, g: 0, b: 0, a: r ? 255 : 0 })),
    });
    const goldens = [
      [1, 2, 3, 4],
      [2, 1, 4, 3],
      [3, 4, 1, 2],
      [4, 3, 2, 1],
      [3, 1, 4, 2],
      [1, 3, 2, 4],
      [4, 2, 3, 1],
      [2, 4, 1, 3],
    ];
    const input: Tilemap = {
      layerId: "tiles",
      tileWidth: 2,
      tileHeight: 2,
      columns: 1,
      rows: 1,
      tiles: [tile],
      cells: [ref],
    };
    let index = 0;
    for (const rotate90 of [false, true])
      for (const flipY of [false, true])
        for (const flipX of [false, true]) {
          input.cells = [{ tileIndex: 0, rotate90, flipX, flipY }];
          expect([...renderTilemap(input, palette).data].filter((_, i) => i % 4 === 0)).toEqual(
            goldens[index++],
          );
        }
  });

  test("dedupe retains first row-major representative and reconstructs all orientations exactly", () => {
    const rows = [
      [1, 2, 2, 1, 3, 4, 4, 3, 3, 1, 1, 3, 4, 2, 2, 4],
      [3, 4, 4, 3, 1, 2, 2, 1, 4, 2, 2, 4, 3, 1, 1, 3],
    ];
    const source = createRgbaBuffer(
      16,
      2,
      new Uint8ClampedArray(rows.flat().flatMap((r) => [r, 7, 8, 0])),
    );
    const result = deduplicateTiles(source, 2, 2, "tiles");
    expect(result.tiles).toHaveLength(1);
    expect([...result.tiles[0]!.data]).toEqual([1, 7, 8, 0, 2, 7, 8, 0, 3, 7, 8, 0, 4, 7, 8, 0]);
    expect([...renderTilemap(result).data]).toEqual([...source.data]);
    result.tiles[0]!.data[0] = 99;
    expect(source.data[0]).toBe(1);
    const indexed = deduplicateTiles(
      createIndexedBuffer(2, 1, new Uint8Array([1, 2])),
      1,
      1,
      "tiles",
    );
    expect(indexed.tiles).toHaveLength(2);
  });

  test("dedupe verifies exact bytes after a real FNV hash collision", () => {
    const source = createRgbaBuffer(
      2,
      1,
      new Uint8ClampedArray([230, 161, 250, 162, 194, 80, 218, 187]),
    );
    const result = deduplicateTiles(source, 1, 1, "tiles");
    expect(result.tiles).toHaveLength(2);
    expect(result.cells.map((cell) => cell?.tileIndex)).toEqual([0, 1]);
    expect([...renderTilemap(result).data]).toEqual([...source.data]);
  });

  test("real History updates shared instances, cache, stamps, undo and redo exactly", () => {
    const { project, history } = install();
    const original = serializeProject(project);
    const compositor = new Compositor();
    expect(
      compositor.composite(project.sprites[0]!, 0, { palette: project.palettes[0]! }).data[3],
    ).toBe(255);
    history.execute({
      type: "SetTile",
      params: {
        spriteId: "sprite",
        layerId: "tiles",
        tileIndex: 0,
        buffer: serializeBuffer(createIndexedBuffer(1, 1)),
      },
    });
    expect([
      ...compositor.composite(project.sprites[0]!, 0, { palette: project.palettes[0]! }).data,
    ]).toEqual(Array(8).fill(0));
    history.undo();
    expect(serializeProject(project)).toBe(original);
    history.execute({
      type: "StampTiles",
      params: { spriteId: "sprite", layerId: "tiles", cells: [{ x: 1, y: 0, ref: null }] },
    });
    const stamped = serializeProject(project);
    expect([...composite(project.sprites[0]!, 0, { palette: project.palettes[0]! }).data]).toEqual([
      1, 2, 3, 255, 0, 0, 0, 0,
    ]);
    history.undo();
    expect(serializeProject(project)).toBe(original);
    history.redo();
    expect(serializeProject(project)).toBe(stamped);
  });

  test("one shared tile edit propagates literal transformed pixels through the compositor and undo", () => {
    const project = fixture();
    const sprite = project.sprites[0]!;
    sprite.width = 4;
    sprite.height = 2;
    sprite.colorMode = "rgba";
    const history = new History(project);
    const tile = (values: number[]) =>
      createRgbaBuffer(2, 2, new Uint8ClampedArray(values.flatMap((r) => [r, 0, 0, 255])));
    history.execute({
      type: "SetTilemap",
      params: {
        spriteId: "sprite",
        map: serializeTilemap({
          layerId: "tiles",
          tileWidth: 2,
          tileHeight: 2,
          columns: 2,
          rows: 1,
          tiles: [tile([1, 2, 3, 4])],
          cells: [ref, { ...ref, rotate90: true, flipX: true }],
        }),
      },
    });
    const compositor = new Compositor();
    const pixels = () =>
      [...compositor.composite(project.sprites[0]!, 0).data].filter((_, index) => index % 4 === 0);
    expect(pixels()).toEqual([1, 2, 1, 3, 3, 4, 2, 4]);
    history.execute({
      type: "SetTile",
      params: {
        spriteId: "sprite",
        layerId: "tiles",
        tileIndex: 0,
        buffer: serializeBuffer(tile([5, 6, 7, 8])),
      },
    });
    expect(pixels()).toEqual([5, 6, 5, 7, 7, 8, 6, 8]);
    history.undo();
    expect(pixels()).toEqual([1, 2, 1, 3, 3, 4, 2, 4]);
    history.redo();
    expect(pixels()).toEqual([5, 6, 5, 7, 7, 8, 6, 8]);
  });

  test("static maps compose through group visibility and opacity on every frame", () => {
    const { project, history } = install();
    history.execute({
      type: "AddLayer",
      params: {
        spriteId: "sprite",
        layer: createLayer({ id: "group", type: "group", opacity: 128 }),
      },
    });
    history.execute({
      type: "ReorderLayer",
      params: { spriteId: "sprite", layerId: "tiles", parentId: "group", index: 0 },
    });
    history.execute({ type: "AddFrame", params: { spriteId: "sprite", durationMs: 23 } });
    expect(composite(project.sprites[0]!, 1, { palette: project.palettes[0]! }).data[3]).toBe(128);
    history.execute({
      type: "SetLayerProperties",
      params: { spriteId: "sprite", layerId: "group", visible: false },
    });
    expect([...composite(project.sprites[0]!, 1, { palette: project.palettes[0]! }).data]).toEqual(
      Array(8).fill(0),
    );
  });

  test("clone, snapshot and native preserve owned bytes, flags, empty cells and old documents", () => {
    const { project } = install();
    project.sprites[0]!.tilemaps![0]!.cells[1] = null;
    const exact = serializeProject(project);
    for (const copy of [
      cloneProject(project),
      deserializeProject(exact),
      decodeNative(encodeNative(project)),
    ]) {
      expect(serializeProject(copy)).toBe(exact);
      copy.sprites[0]!.tilemaps![0]!.tiles[0]!.data[0] = 0;
      expect(project.sprites[0]!.tilemaps![0]!.tiles[0]!.data[0]).toBe(1);
    }
    expect(deserializeProject(serializeProject(fixture())).sprites[0]!.tilemaps).toBeUndefined();
  });

  test("locked tilemaps and groups protect commands and both raw patch endpoints including recolors", () => {
    const { project, history } = install();
    const before = cloneProject(project);
    history.execute({
      type: "SetLayerProperties",
      params: { spriteId: "sprite", layerId: "tiles", locked: true },
    });
    const exact = serializeProject(project);
    for (const command of [
      {
        type: "SetTile",
        params: {
          spriteId: "sprite",
          layerId: "tiles",
          tileIndex: 0,
          buffer: serializeBuffer(createIndexedBuffer(1, 1)),
        },
      },
      {
        type: "StampTiles",
        params: { spriteId: "sprite", layerId: "tiles", cells: [{ x: 0, y: 0, ref: null }] },
      },
      {
        type: "SetPalette",
        params: {
          paletteId: "palette",
          colors: [
            { r: 0, g: 0, b: 0, a: 0 },
            { r: 9, g: 9, b: 9, a: 255 },
          ],
        },
      },
    ])
      expect(() => history.execute(command)).toThrow(/locked/i);
    const altered = cloneProject(project);
    altered.sprites[0]!.layers[0]!.locked = false;
    altered.sprites[0]!.tilemaps![0]!.cells[0] = null;
    expect(() => applyPatch(project, rootPatch(project, altered))).toThrow(/locked/i);
    altered.sprites[0]!.layers[0]!.locked = true;
    expect(() => applyPatch(before, rootPatch(before, altered))).toThrow(/locked/i);
    expect(serializeProject(project)).toBe(exact);
  });

  test("duplicate/remove layers own tile bytes while frame changes preserve static grids", () => {
    const { project, history } = install();
    history.execute({
      type: "DuplicateLayer",
      params: { spriteId: "sprite", layerId: "tiles", ids: [{ sourceId: "tiles", id: "copy" }] },
    });
    expect(project.sprites[0]!.tilemaps).toHaveLength(2);
    expect(project.sprites[0]!.tilemaps![0]!.tiles[0]!.data).not.toBe(
      project.sprites[0]!.tilemaps![1]!.tiles[0]!.data,
    );
    history.execute({ type: "AddFrame", params: { spriteId: "sprite" } });
    history.execute({ type: "DuplicateFrame", params: { spriteId: "sprite", frameIndex: 0 } });
    history.execute({ type: "RemoveFrame", params: { spriteId: "sprite", frameIndex: 0 } });
    expect(project.sprites[0]!.tilemaps).toHaveLength(2);
    history.execute({ type: "RemoveLayer", params: { spriteId: "sprite", layerId: "copy" } });
    expect(project.sprites[0]!.tilemaps).toHaveLength(1);
    history.undo();
    expect(project.sprites[0]!.tilemaps).toHaveLength(2);
  });

  test("unsupported canvas operations reject atomically and color conversion preserves tiles", () => {
    const { project, history } = install();
    const exact = serializeProject(project);
    for (const command of [
      {
        type: "ResizeCanvas",
        params: { spriteId: "sprite", width: 3, height: 1, anchor: "top-left" },
      },
      { type: "ScaleSprite", params: { spriteId: "sprite", factor: 2 } },
      { type: "TrimSprite", params: { spriteId: "sprite" } },
      { type: "Flatten", params: { spriteId: "sprite", layerId: "flat" } },
    ]) {
      expect(() => history.execute(command)).toThrow(/tilemap/i);
      expect(serializeProject(project)).toBe(exact);
    }
    history.execute({
      type: "ConvertColorMode",
      params: { spriteId: "sprite", colorMode: "rgba" },
    });
    expect([...project.sprites[0]!.tilemaps![0]!.tiles[0]!.data]).toEqual([1, 2, 3, 255]);
    history.undo();
    expect(serializeProject(project)).toBe(exact);
  });

  test("validation rejects invalid grids, references, modes, overlapping ownership and non-square rotations", () => {
    const invalid: Tilemap[] = [
      { ...map(), columns: 1.5 },
      { ...map(), cells: [ref] },
      { ...map(), cells: [{ ...ref, tileIndex: 1 }, null] },
      { ...map(), tileWidth: 2 },
      { ...map(), columns: 2048, tileWidth: 2048 },
    ];
    for (const candidate of invalid) expect(() => renderTilemap(candidate)).toThrow();
    expect(() => deduplicateTiles(createIndexedBuffer(3, 1), 2, 1, "tiles")).toThrow();
    const rectangular = {
      ...map(),
      tileWidth: 2,
      tiles: [createIndexedBuffer(2, 1)],
      cells: [{ ...ref, rotate90: true }, null],
    };
    expect(() => renderTilemap(rectangular)).toThrow(/square/i);
    const { project, history } = install();
    const exact = serializeProject(project);
    for (const cells of [
      [{ x: 2, y: 0, ref }],
      [{ x: 0.5, y: 0, ref }],
      [{ x: 0, y: 0, ref: { ...ref, tileIndex: 9 } }],
    ]) {
      expect(() =>
        history.execute({
          type: "StampTiles",
          params: { spriteId: "sprite", layerId: "tiles", cells },
        }),
      ).toThrow();
      expect(serializeProject(project)).toBe(exact);
    }
    const tile = project.sprites[0]!.tilemaps![0]!.tiles[0]!;
    project.sprites[0]!.tilemaps![0]!.tiles.push(tile);
    expect(() => projectSchema.parse(project)).toThrow(/independent/i);
  });

  test("CSV, JSON and Tiled export use unsigned GIDs preserving all eight flags and zero empties", () => {
    const input: Tilemap = {
      layerId: "tiles",
      tileWidth: 1,
      tileHeight: 1,
      columns: 9,
      rows: 1,
      tiles: [createIndexedBuffer(1, 1)],
      cells: [],
    };
    for (const rotate90 of [false, true])
      for (const flipY of [false, true])
        for (const flipX of [false, true]) input.cells.push({ ...ref, rotate90, flipX, flipY });
    input.cells.push(null);
    const gids = [
      1, 2147483649, 1073741825, 3221225473, 2684354561, 536870913, 3758096385, 1610612737, 0,
    ];
    expect(exportTilemap(input, "csv")).toBe(gids.join(","));
    expect(JSON.parse(exportTilemap(input, "json")).cells).toEqual(gids);
    const tiled = JSON.parse(exportTilemap(input, "tiled", "actual.png"));
    expect(tiled.layers[0].data).toEqual(gids);
    expect(tiled.tilesets[0]).toMatchObject({
      image: "actual.png",
      firstgid: 1,
      tilecount: 1,
      columns: 1,
      imagewidth: 1,
      imageheight: 1,
    });
    expect(renderTileset(input, createPalette())).toMatchObject({
      colorMode: "rgba",
      width: 1,
      height: 1,
    });
  });

  test("resource and payload guards reject before a command changes project or history", () => {
    const { project, history } = install();
    const exact = serializeProject(project);
    const count = history.undoCount;
    for (const candidate of [
      {
        ...serializeTilemap(map()),
        tiles: [{ colorMode: "indexed", width: 1, height: 1, encoding: "base64", data: "AR==" }],
      },
      {
        ...serializeTilemap(map()),
        tileWidth: 2048,
        tileHeight: 2048,
        columns: 1,
        rows: 1,
        cells: [ref],
        tiles: Array.from({ length: 2 }, () => ({
          colorMode: "rgba",
          width: 2048,
          height: 2048,
          encoding: "base64",
          data: "AA==",
        })),
      },
      {
        ...serializeTilemap(map()),
        tiles: Array(4097).fill(serializeBuffer(createIndexedBuffer(1, 1))),
      },
    ]) {
      expect(() =>
        history.execute({ type: "SetTilemap", params: { spriteId: "sprite", map: candidate } }),
      ).toThrow();
      expect(serializeProject(project)).toBe(exact);
      expect(history.undoCount).toBe(count);
    }
    const snapshot = JSON.parse(exact);
    snapshot.sprites[0].tilemaps = Array.from({ length: 5 }, (_, index) => ({
      layerId: `tiles${index}`,
      tileWidth: 2048,
      tileHeight: 2048,
      columns: 1,
      rows: 1,
      cells: [ref],
      tiles: [{ colorMode: "rgba", width: 2048, height: 2048, encoding: "base64", data: "AA==" }],
    }));
    expect(() => deserializeProject(JSON.stringify(snapshot))).toThrow(/aggregate|payload/i);
  });

  test("native RGBA tiles preserve hidden bytes and transforms", () => {
    const project = fixture();
    project.sprites[0]!.colorMode = "rgba";
    const source = {
      ...map(),
      cells: [{ ...ref, flipX: true, flipY: true, rotate90: true }, null],
      tiles: [createRgbaBuffer(1, 1, new Uint8ClampedArray([9, 8, 7, 0]))],
    };
    new History(project).execute({
      type: "SetTilemap",
      params: { spriteId: "sprite", map: serializeTilemap(source) },
    });
    const copy = decodeNative(encodeNative(project));
    expect(serializeProject(copy)).toBe(serializeProject(project));
    expect([...copy.sprites[0]!.tilemaps![0]!.tiles[0]!.data]).toEqual([9, 8, 7, 0]);
  });

  test("native tile metadata rejects aggregate planes and bad assets before raster decode", () => {
    const { project } = install();
    const bytes = encodeNative(project);
    for (const kind of ["aggregate", "geometry", "encoding", "missing", "reference"]) {
      const files = unzipSync(bytes);
      const manifest = JSON.parse(strFromU8(files["project.json"]!));
      const sprite = manifest.project.sprites[0];
      const payload = sprite.tilemaps[0];
      if (kind === "aggregate")
        sprite.tilemaps = Array.from({ length: 5 }, (_, index) => ({
          ...payload,
          layerId: `tiles${index}`,
          tileWidth: 2048,
          tileHeight: 2048,
          columns: 1,
          rows: 1,
          cells: [ref],
          tiles: [{ ...payload.tiles[0], width: 2048, height: 2048, encoding: "rgba" }],
        }));
      if (kind === "geometry") {
        payload.tileWidth = 2;
        payload.tiles[0].width = 2;
      }
      if (kind === "encoding") payload.tiles[0].encoding = "rgba";
      if (kind === "missing") payload.tiles[0].path = "cels/1.png";
      if (kind === "reference") payload.cells[0].tileIndex = 9;
      files["project.json"] = strToU8(JSON.stringify(manifest));
      expect(() => decodeNative(zipSync(files))).toThrow(
        kind === "aggregate" ? /aggregate/i : undefined,
      );
    }
  });

  test("commands own input refs and byte payloads; invalid batches leave both history endpoints intact", () => {
    const project = fixture();
    const history = new History(project);
    const source = serializeTilemap(map());
    history.execute({ type: "SetTilemap", params: { spriteId: "sprite", map: source } });
    source.cells[0]!.flipX = true;
    source.tiles[0]!.data = "AA==";
    expect(project.sprites[0]!.tilemaps![0]!.cells[0]!.flipX).toBe(false);
    expect(project.sprites[0]!.tilemaps![0]!.tiles[0]!.data[0]).toBe(1);
    const exact = serializeProject(project);
    expect(() =>
      history.execute({
        type: "Batch",
        params: {
          commands: [
            {
              type: "StampTiles",
              params: { spriteId: "sprite", layerId: "tiles", cells: [{ x: 0, y: 0, ref: null }] },
            },
            {
              type: "SetTile",
              params: {
                spriteId: "sprite",
                layerId: "tiles",
                tileIndex: 0,
                buffer: serializeBuffer(createIndexedBuffer(2, 1)),
              },
            },
          ],
        },
      }),
    ).toThrow();
    expect(serializeProject(project)).toBe(exact);
    expect(history.undoCount).toBe(1);
  });

  test("group locks protect deletion, stamping and raw recolor even after reparenting", () => {
    const { project, history } = install();
    history.execute({
      type: "AddLayer",
      params: { spriteId: "sprite", layer: createLayer({ id: "group", type: "group" }) },
    });
    history.execute({
      type: "AddLayer",
      params: { spriteId: "sprite", layer: createLayer({ id: "spare" }) },
    });
    history.execute({
      type: "ReorderLayer",
      params: { spriteId: "sprite", layerId: "tiles", parentId: "group", index: 0 },
    });
    history.execute({
      type: "SetLayerProperties",
      params: { spriteId: "sprite", layerId: "group", locked: true },
    });
    const exact = serializeProject(project);
    expect(() =>
      history.execute({ type: "RemoveLayer", params: { spriteId: "sprite", layerId: "group" } }),
    ).toThrow(/locked/i);
    expect(() =>
      history.execute({
        type: "StampTiles",
        params: { spriteId: "sprite", layerId: "tiles", cells: [{ x: 0, y: 0, ref: null }] },
      }),
    ).toThrow(/locked/i);
    const altered = cloneProject(project);
    delete altered.sprites[0]!.layers.find((layer) => layer.id === "tiles")!.parentId;
    altered.palettes[0]!.colors[1]!.r = 99;
    expect(() => applyPatch(project, rootPatch(project, altered))).toThrow(/locked/i);
    expect(serializeProject(project)).toBe(exact);
  });

  test("palette remapping and conversion update tile owners including unplaced tiles", () => {
    const { project, history } = install();
    project.palettes[0]!.colors.push({ r: 4, g: 5, b: 6, a: 255 });
    project.sprites[0]!.tilemaps![0]!.tiles.push(createIndexedBuffer(1, 1, new Uint8Array([2])));
    const before = serializeProject(project);
    history.execute({
      type: "SetPalette",
      params: {
        paletteId: "palette",
        colors: [
          project.palettes[0]!.colors[0]!,
          project.palettes[0]!.colors[2]!,
          project.palettes[0]!.colors[1]!,
        ],
        remap: [0, 2, 1],
      },
    });
    expect(project.sprites[0]!.tilemaps![0]!.tiles.map((tile) => [...tile.data])).toEqual([
      [2],
      [1],
    ]);
    expect(composite(project.sprites[0]!, 0, { palette: project.palettes[0]! }).data[0]).toBe(1);
    history.undo();
    expect(serializeProject(project)).toBe(before);
    history.execute({
      type: "ConvertColorMode",
      params: { spriteId: "sprite", colorMode: "rgba" },
    });
    expect(project.sprites[0]!.tilemaps![0]!.tiles.map((tile) => [...tile.data])).toEqual([
      [1, 2, 3, 255],
      [4, 5, 6, 255],
    ]);
    history.execute({
      type: "ConvertColorMode",
      params: { spriteId: "sprite", colorMode: "indexed" },
    });
    expect(project.sprites[0]!.tilemaps![0]!.tiles.map((tile) => [...tile.data])).toEqual([
      [1],
      [2],
    ]);
  });
});
