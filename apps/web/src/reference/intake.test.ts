import { createProject } from "@dottery/core";
import { History } from "@dottery/core/commands";
import { encodePng } from "@dottery/core/formats";
import { expect, test } from "vitest";
import { appendReferenceColors, decodeReferenceRaster, prepareReference } from "./intake.js";

test("fits and stores the untouched PNG below the canvas at half opacity", async () => {
  const bytes = encodePng({
    width: 2,
    height: 1,
    data: new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 0]),
  });
  const prepared = await prepareReference(
    new Blob([new Uint8Array(bytes)], { type: "image/png" }),
    "Trace.png",
    { width: 1, height: 1 },
  );
  expect(prepared.reference).toMatchObject({
    name: "Trace",
    x: 0,
    y: 0,
    scale: 0.5,
    placement: "below",
    opacity: 50,
    visible: true,
  });
  expect(
    Uint8Array.from(atob(prepared.asset.data), (character) => character.charCodeAt(0)),
  ).toEqual(bytes);
});

test("rejects non-PNG bytes before reporting a loaded reference", async () => {
  await expect(
    prepareReference(new Blob(["not an image"], { type: "image/png" }), "fake.png", {
      width: 8,
      height: 8,
    }),
  ).rejects.toThrow(/PNG/i);
});

test("a reference preview rejects metadata that disagrees with its source header", () => {
  const bytes = encodePng({ width: 1, height: 1, data: new Uint8ClampedArray(4) });
  expect(() =>
    decodeReferenceRaster({ bytes, mime: "image/png" }, { width: 2, height: 1 }),
  ).toThrow(/dimensions/i);
});

test("reference swatches append with identity remapping for every existing indexed entry", () => {
  const transparent = { r: 0, g: 0, b: 0, a: 0 };
  const existing = { r: 1, g: 2, b: 3, a: 255 };
  const swatch = { r: 4, g: 5, b: 6, a: 255 };
  const palette = { id: "palette", name: "Shared", colors: [transparent, existing, existing] };
  expect(appendReferenceColors(palette, [transparent, existing, swatch, swatch], true)).toEqual({
    type: "SetPalette",
    params: {
      paletteId: "palette",
      colors: [transparent, existing, existing, swatch],
      remap: [0, 1, 2],
    },
  });
  expect(palette.colors).toEqual([transparent, existing, existing]);
});

test("an RGBA project can append reference colors to an opaque-first palette", () => {
  const first = { r: 1, g: 2, b: 3, a: 255 };
  const added = { r: 30, g: 40, b: 60, a: 255 };
  const palette = { id: "opaque", name: "Opaque palette", colors: [first] };
  const project = createProject({ palettes: [palette] });
  const command = appendReferenceColors(palette, [added]);
  if (!command) throw new Error("Expected a palette append command");
  new History(project).execute(command);
  expect(project.palettes[0]?.colors).toEqual([first, added]);
});
