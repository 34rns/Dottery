import { zlibSync } from "fflate";
import { expect, test } from "vitest";
import { serializeProject } from "../model/serialization.js";
import { decodeAseprite, decodeNative, encodeNative } from "./index.js";

function fields(length: number, write: (view: DataView) => void) {
  const result = new Uint8Array(length);
  write(new DataView(result.buffer));
  return result;
}

function concat(...parts: Uint8Array[]) {
  const bytes = new Uint8Array(parts.reduce((size, part) => size + part.length, 0));
  let start = 0;
  for (const part of parts) {
    bytes.set(part, start);
    start += part.length;
  }
  return bytes;
}

const word = (value: number) => fields(2, (view) => view.setUint16(0, value, true));
const string = (text: string) =>
  concat(
    word(text.length),
    Uint8Array.from(text, (c) => c.charCodeAt(0)),
  );

function chunk(type: number, ...parts: Uint8Array[]) {
  const data = concat(...parts);
  return concat(
    fields(6, (view) => {
      view.setUint32(0, 6 + data.length, true);
      view.setUint16(4, type, true);
    }),
    data,
  );
}

function layer(name: string, type = 0, depth = 0, blend = 0, flags = 3) {
  return chunk(
    0x2004,
    word(flags),
    word(type),
    word(depth),
    new Uint8Array(4),
    word(blend),
    Uint8Array.of(222, 0, 0, 0),
    string(name),
  );
}

function cel(type: number, payload: Uint8Array, opacity = 255, x = -1) {
  return chunk(
    0x2005,
    word(1),
    word(x),
    word(1),
    Uint8Array.of(opacity),
    word(type),
    new Uint8Array(7),
    payload,
  );
}

function frame(duration: number, ...chunks: Uint8Array[]) {
  const data = concat(...chunks);
  return concat(
    fields(16, (view) => {
      view.setUint32(0, 16 + data.length, true);
      view.setUint16(4, 0xf1fa, true);
      view.setUint16(6, 0xffff, true);
      view.setUint16(8, duration, true);
      view.setUint32(12, chunks.length, true);
    }),
    data,
  );
}

function aseprite(depth: number, ...frames: Uint8Array[]) {
  const data = concat(...frames);
  return concat(
    fields(128, (view) => {
      view.setUint32(0, 128 + data.length, true);
      view.setUint16(4, 0xa5e0, true);
      view.setUint16(6, frames.length, true);
      view.setUint16(8, 4, true);
      view.setUint16(10, 4, true);
      view.setUint16(12, depth, true);
      view.setUint32(14, 3, true);
      view.setUint16(18, 65, true);
      view.setUint8(28, 1);
      view.setUint16(32, 2, true);
      view.setUint8(34, 2);
      view.setUint8(35, 1);
      view.setInt16(36, -3, true);
      view.setUint16(40, 4, true);
      view.setUint16(42, 4, true);
    }),
    data,
  );
}

const layers = [layer("Group", 1), layer("Ink", 0, 1, 1, 1)];
const raw = Uint8Array.of(9, 8, 7, 0, 30, 40, 50, 200);
const tag = chunk(
  0x2018,
  word(1),
  new Uint8Array(8),
  word(0),
  word(1),
  Uint8Array.of(1),
  word(3),
  new Uint8Array(10),
  string("Walk"),
);

test("imports compressed and linked cels, offsets, group properties, timing and tags", () => {
  const file = aseprite(
    32,
    frame(0, ...layers, cel(2, concat(word(2), word(1), zlibSync(raw))), tag),
    frame(175, cel(1, word(0), 255, 1)),
  );
  const wrapped = concat(Uint8Array.of(99), file, Uint8Array.of(88));
  const project = decodeAseprite(wrapped.subarray(1, -1), "Courier");
  const sprite = project.sprites[0];
  expect(sprite).toMatchObject({
    name: "Courier",
    width: 4,
    height: 4,
    pixelAspect: { x: 2, y: 1 },
    gridSettings: { w: 4, h: 4, offsetX: -3, offsetY: 0 },
  });
  expect(sprite?.layers[1]).toMatchObject({
    name: "Ink",
    parentId: sprite?.layers[0]?.id,
    opacity: 222,
    locked: true,
    blendMode: "multiply",
  });
  expect(sprite?.frames.map((frame) => frame.durationMs)).toEqual([65, 175]);
  expect(sprite?.tags).toEqual([{ from: 0, to: 1, name: "Walk", direction: "reverse", repeat: 3 }]);
  expect(sprite?.cels.map(({ x, y }) => [x, y])).toEqual([
    [-1, 1],
    [1, 1],
  ]);
  expect(sprite?.cels[0]?.buffer.data).toEqual(new Uint8ClampedArray(raw));
  expect(sprite?.cels[1]?.buffer).toBe(sprite?.cels[0]?.buffer);
  expect(serializeProject(decodeNative(encodeNative(project)))).toBe(serializeProject(project));
});

test("expands indexed cels with their frame palette and nonzero transparent index", () => {
  const modern = (green: number) =>
    chunk(
      0x2019,
      fields(20, (view) => {
        view.setUint32(0, 2, true);
        view.setUint32(8, 1, true);
      }),
      word(1),
      Uint8Array.of(31, green, 5, 255),
      string("Ink"),
      word(0),
      Uint8Array.of(8, 9, 10, 255),
    );
  const old = chunk(4, word(1), Uint8Array.of(0, 2, 99, 0, 0, 0, 0, 0));
  const project = decodeAseprite(
    aseprite(
      8,
      frame(100, ...layers, old, cel(0, concat(word(2), word(1), Uint8Array.of(0, 1))), modern(42)),
      frame(100, cel(1, word(0), 128), modern(99)),
    ),
  );
  const result = project.sprites[0]?.cels;
  expect(result?.[0]?.buffer.data).toEqual(new Uint8ClampedArray([31, 42, 5, 255, 8, 9, 10, 0]));
  expect(result?.[1]?.buffer.data).toEqual(new Uint8ClampedArray([31, 99, 5, 128, 8, 9, 10, 0]));
  expect(result?.[1]?.linkedTo).toBeUndefined();
  expect(project.palettes[0]?.colors[0]).toMatchObject({ g: 99, name: "Ink" });
});

test("imports raw grayscale with integer cel opacity", () => {
  const project = decodeAseprite(
    aseprite(
      16,
      frame(1, ...layers, cel(0, concat(word(1), word(1), Uint8Array.of(123, 150)), 128)),
    ),
  );
  expect(project.sprites[0]?.cels[0]?.buffer.data).toEqual(
    new Uint8ClampedArray([123, 123, 123, 75]),
  );
});

test("rejects incomplete containers, invalid compressed payloads, cyclic links and unsupported tilemaps", () => {
  const valid = aseprite(32, frame(1, ...layers, cel(0, concat(word(2), word(1), raw))));
  for (const input of [
    valid.subarray(0, 100),
    valid.subarray(0, -1),
    aseprite(32, frame(1, ...layers, cel(2, concat(word(1), word(1), zlibSync(raw))))),
    aseprite(32, frame(1, ...layers, cel(1, word(1))), frame(1, cel(1, word(0)))),
  ])
    expect(() => decodeAseprite(input)).toThrow();
  expect(() => decodeAseprite(aseprite(32, frame(1, layer("Unsupported", 2))))).toThrow(/tilemap/i);
});
