import {
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  serializeProject,
} from "@dottery/core";
import { History } from "@dottery/core/commands";
import { decodePng } from "@dottery/core/formats";
import { describe, expect, it } from "vitest";
import { defaultExportSettings, prepareExport } from "./export.js";

const R = [255, 0, 0, 255],
  B = [0, 0, 255, 255],
  T = [0, 0, 0, 0];

function fixture() {
  return createProject({
    id: "project",
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        name: "Hero/idle",
        width: 2,
        height: 1,
        paletteId: "palette",
        layers: [createLayer({ id: "ink" })],
        frames: [100, 230, 370].map((durationMs, index) => ({ index, durationMs })),
        cels: [
          [...R, ...T],
          [...T, ...B],
          [...B, ...R],
        ].map((pixels, frameIndex) => ({
          layerId: "ink",
          frameIndex,
          x: 0,
          y: 0,
          buffer: createRgbaBuffer(2, 1, new Uint8ClampedArray(pixels)),
        })),
        tags: [
          { name: "back:run", from: 0, to: 2, direction: "reverse", repeat: 3 },
          { name: "bounce", from: 0, to: 2, direction: "pingpong", repeat: 1 },
        ],
      }),
    ],
  });
}

describe("web export adapter", () => {
  it("encodes a literal PNG golden and keeps bytes, identities and history untouched", () => {
    const project = fixture(),
      history = new History(project);
    const before = serializeProject(project),
      cel = project.sprites[0]?.cels[0];
    const prepared = prepareExport(project, "sprite", 1, defaultExportSettings());
    const files = prepared.encode();
    expect(files.map((file) => file.filename)).toEqual(["Hero_idle_current_0001.png"]);
    expect([...decodePng(files[0]?.data as Uint8Array).data]).toEqual([...T, ...B]);
    expect([...(prepared.images[0]?.data ?? [])]).toEqual([...T, ...B]);
    expect(serializeProject(project)).toBe(before);
    expect(project.sprites[0]?.cels[0]).toBe(cel);
    expect(history.undoCount).toBe(0);
    expect(history.redoCount).toBe(0);
  });

  it("trims alpha before nearest scale and fills padding/background with core blending", () => {
    const prepared = prepareExport(fixture(), "sprite", 0, {
      ...defaultExportSettings(),
      trim: true,
      scale: 2,
      padding: 1,
      background: "#00ff00",
    });
    const image = decodePng(prepared.encode()[0]?.data as Uint8Array);
    expect([image.width, image.height]).toEqual([4, 4]);
    const G = [0, 255, 0, 255];
    expect([...image.data]).toEqual([
      ...G,
      ...G,
      ...G,
      ...G,
      ...G,
      ...R,
      ...R,
      ...G,
      ...G,
      ...R,
      ...R,
      ...G,
      ...G,
      ...G,
      ...G,
      ...G,
    ]);
  });

  it.each([
    ["horizontal", 6, 1],
    ["vertical", 2, 3],
    ["grid", 4, 2],
    ["packed", 4, 2],
    ["by-tag", 8, 2],
  ] as const)(
    "previews and encodes %s sheet with truthful image/frame metadata",
    (layout, w, h) => {
      const prepared = prepareExport(fixture(), "sprite", 0, {
        ...defaultExportSettings(),
        format: "sheet",
        range: "all",
        layout,
        columns: 2,
        filenameTemplate: "{sprite}_{tag}_{frame}",
      });
      const files = prepared.encode(),
        png = files.find((file) => file.mime === "image/png");
      const image = decodePng(png?.data as Uint8Array);
      expect([image.width, image.height]).toEqual([w, h]);
      expect(image.data).toEqual(prepared.images[0]?.data);
      const metadata = JSON.parse(
        new TextDecoder().decode(files.find((file) => file.mime === "application/json")?.data),
      );
      expect(metadata.meta.image).toBe(png?.filename);
      expect(metadata.frames.map((frame: { filename: string }) => frame.filename)).toEqual(
        prepared.frameNames,
      );
      expect(new Set(prepared.frameNames).size).toBe(prepared.frameNames.length);
      const first = metadata.frames[0].frame;
      expect([
        ...image.data.slice((first.y * w + first.x) * 4, (first.y * w + first.x) * 4 + 4),
      ]).toEqual(layout === "by-tag" ? B : R);
    },
  );

  it("exports tag direction/durations and resolves case-insensitive filename collisions deterministically", () => {
    const prepared = prepareExport(fixture(), "sprite", 0, {
      ...defaultExportSettings(),
      format: "sequence",
      range: "tag",
      tag: "back:run",
      filenameTemplate: "../CON",
    });
    const files = prepared.encode();
    expect(files.map((file) => file.filename)).toEqual(["_CON.png", "_CON_2.png", "_CON_3.png"]);
    expect(files.map((file) => [...decodePng(file.data).data])).toEqual([
      [...B, ...R],
      [...T, ...B],
      [...R, ...T],
    ]);
    const bounce = prepareExport(fixture(), "sprite", 0, {
      ...defaultExportSettings(),
      format: "sequence",
      range: "tag",
      tag: "bounce",
    });
    expect(bounce.frameNames).toHaveLength(4);
    expect(bounce.encode().map((file) => [...decodePng(file.data).data])).toEqual([
      [...R, ...T],
      [...T, ...B],
      [...B, ...R],
      [...T, ...B],
    ]);
  });

  it("encodes GIF/APNG with selected tag timing/repeat and preserves the source", () => {
    const project = fixture(),
      before = serializeProject(project);
    for (const format of ["gif", "apng"] as const) {
      const prepared = prepareExport(project, "sprite", 0, {
        ...defaultExportSettings(),
        format,
        range: "tag",
        tag: "back:run",
        background: "#ffffff",
      });
      const data = prepared.encode()[0]?.data as Uint8Array;
      if (format === "gif") {
        expect(new TextDecoder().decode(data.slice(0, 6))).toBe("GIF89a");
        const delays: number[] = [];
        for (let i = 0; i < data.length - 7; i++)
          if (data[i] === 0x21 && data[i + 1] === 0xf9 && data[i + 2] === 4)
            delays.push(((data[i + 4] ?? 0) | ((data[i + 5] ?? 0) << 8)) * 10);
        expect(delays).toEqual([370, 230, 100]);
        const loop = new TextDecoder().decode(data).indexOf("NETSCAPE2.0");
        expect(data[loop + 13]).toBe(2);
      } else {
        const staticChunks: Uint8Array[] = [data.slice(0, 8)];
        for (let at = 8; at < data.length; ) {
          const size = new DataView(data.buffer, data.byteOffset + at).getUint32(0);
          const type = new TextDecoder().decode(data.slice(at + 4, at + 8));
          if (["IHDR", "IDAT", "IEND"].includes(type))
            staticChunks.push(data.slice(at, at + size + 12));
          at += size + 12;
        }
        const staticPng = new Uint8Array(
          staticChunks.reduce((sum, chunk) => sum + chunk.length, 0),
        );
        let offset = 0;
        for (const chunk of staticChunks) {
          staticPng.set(chunk, offset);
          offset += chunk.length;
        }
        expect([...decodePng(staticPng).data]).toEqual([...B, ...R]);
        const controls: number[] = [];
        for (let at = 8; at < data.length; ) {
          const v = new DataView(data.buffer, data.byteOffset + at),
            n = v.getUint32(0);
          const type = new TextDecoder().decode(data.slice(at + 4, at + 8));
          if (type === "acTL") expect(v.getUint32(12)).toBe(3);
          if (type === "fcTL") controls.push((v.getUint16(28) / v.getUint16(30)) * 1000);
          at += n + 12;
        }
        expect(controls).toEqual([370, 230, 100]);
      }
    }
    expect(serializeProject(project)).toBe(before);
  });

  it.each([
    { scale: 1.5 },
    { padding: -1 },
    { columns: 0 },
    { spacing: 0.5 },
    { filenameTemplate: "{unknown}" },
    { filenameTemplate: "{sprite" },
    { range: "tag", tag: "missing" },
    { scale: 2048, padding: 4096 },
    { background: "wat" },
  ])("rejects invalid/oversized settings before creating downloads: %j", (patch) => {
    const project = fixture(),
      before = serializeProject(project);
    expect(() =>
      prepareExport(project, "sprite", 0, { ...defaultExportSettings(), ...patch } as ReturnType<
        typeof defaultExportSettings
      >),
    ).toThrow();
    expect(serializeProject(project)).toBe(before);
  });
});
