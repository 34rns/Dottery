import fc from "fast-check";
import { expect, test } from "vitest";
import { deserializeCommand, History, serializeCommand } from "./commands/index.js";
import { composite } from "./compositor/index.js";
import {
  createCel,
  createIndexedBuffer,
  createLayer,
  createLinkedCel,
  createProject,
  createRgbaBuffer,
  createSprite,
  serializeProject,
} from "./index.js";
import { ellipse, floodFill, rectangle } from "./raster/index.js";

const options = { seed: 22026, numRuns: 160 };
const byte = fc.integer({ min: 0, max: 255 });
const color = fc.record({ r: byte, g: byte, b: byte, a: byte });
const coordinate = fc.integer({ min: -2, max: 5 });
const pixel = fc.record({ x: coordinate, y: coordinate, color });
const target = { spriteId: "sprite", layerId: "source", frameIndex: 0 };

function linkedProject() {
  const source = createCel({ layerId: "source", frameIndex: 0, buffer: createRgbaBuffer(4, 4) });
  return createProject({
    palettes: [{ id: "palette", name: "Palette", colors: [{ r: 0, g: 0, b: 0, a: 0 }] }],
    sprites: [
      createSprite({
        id: target.spriteId,
        width: 4,
        height: 4,
        paletteId: "palette",
        layers: [createLayer({ id: "source" }), createLayer({ id: "link" })],
        cels: [source, createLinkedCel(source, { layerId: "link", frameIndex: 0, x: 1 })],
      }),
    ],
  });
}

test("serialized pixel and structural batches undo to the exact linked snapshot and redo deterministically", () => {
  fc.assert(
    fc.property(fc.array(pixel, { maxLength: 40 }), fc.boolean(), (pixels, structural) => {
      const project = linkedProject();
      const history = new History(project);
      const before = serializeProject(project);
      const command = serializeCommand({
        type: "Batch",
        params: {
          commands: [
            { type: "SetPixels", params: { target, pixels } },
            ...(structural ? [{ type: "MoveCel", params: { target, x: -2, y: 1 } }] : []),
          ],
        },
      });
      history.execute(deserializeCommand(command));
      const after = serializeProject(project);
      if (after !== before) {
        expect(history.undoCount).toBe(1);
        history.undo();
        expect(serializeProject(project)).toBe(before);
        expect(project.sprites[0]?.cels[1]?.buffer).toBe(project.sprites[0]?.cels[0]?.buffer);
        history.redo();
        expect(serializeProject(project)).toBe(after);
      } else expect(history.undoCount).toBe(0);
    }),
    options,
  );
});

test("filled and outlined rectangles and ellipses preserve both reflection axes", () => {
  const side = fc.integer({ min: 1, max: 72 });
  fc.assert(
    fc.property(side, side, fc.boolean(), (width, height, filled) => {
      for (const shape of [rectangle, ellipse]) {
        const buffer = createIndexedBuffer(width, height);
        const changed = shape(buffer, { x: 0, y: 0, width, height }, 1, { filled });
        expect(changed.size).toBeGreaterThan(0);
        for (const index of changed) {
          const x = index % width;
          const y = Math.floor(index / width);
          expect(buffer.data[y * width + (width - 1 - x)]).toBe(1);
          expect(buffer.data[(height - 1 - y) * width + x]).toBe(1);
        }
      }
    }),
    options,
  );
});

test("contiguous flood matches a four-neighbor reference on randomized barriers", () => {
  fc.assert(
    fc.property(
      fc.uint8Array({ minLength: 64, maxLength: 64 }),
      fc.integer({ min: 0, max: 63 }),
      (noise, seed) => {
        const width = 8;
        const source = noise.map((value) => value % 3);
        const buffer = createIndexedBuffer(width, width, source);
        const seen = new Set([seed]);
        for (const index of seen) {
          const x = index % width;
          const y = Math.floor(index / width);
          for (const [dx, dy] of [
            [1, 0],
            [-1, 0],
            [0, 1],
            [0, -1],
          ] as const) {
            const nx = x + dx;
            const ny = y + dy;
            const neighbor = ny * width + nx;
            if (nx >= 0 && nx < width && ny >= 0 && ny < width && source[neighbor] === source[seed])
              seen.add(neighbor);
          }
        }
        expect(floodFill(buffer, { x: seed % width, y: Math.floor(seed / width) }, 3)).toEqual(
          seen,
        );
        expect(buffer.data).toEqual(source.map((value, index) => (seen.has(index) ? 3 : value)));
      },
    ),
    options,
  );
});

test("non-overlapping image layers commute even with partial alpha and opacity", () => {
  fc.assert(
    fc.property(color, color, byte, byte, (left, right, leftOpacity, rightOpacity) => {
      const first = createLayer({ id: "left", opacity: leftOpacity });
      const second = createLayer({ id: "right", opacity: rightOpacity });
      const sprite = createSprite({
        width: 2,
        height: 1,
        paletteId: "palette",
        layers: [first, second],
        cels: [
          createCel({
            layerId: first.id,
            frameIndex: 0,
            buffer: createRgbaBuffer(1, 1, new Uint8ClampedArray([left.r, left.g, left.b, left.a])),
          }),
          createCel({
            layerId: second.id,
            frameIndex: 0,
            x: 1,
            buffer: createRgbaBuffer(
              1,
              1,
              new Uint8ClampedArray([right.r, right.g, right.b, right.a]),
            ),
          }),
        ],
      });
      expect(composite(sprite, 0).data).toEqual(
        composite({ ...sprite, layers: [second, first] }, 0).data,
      );
    }),
    options,
  );
});

test("command JSON rejects malformed descriptors and invalid batch members atomically", () => {
  const bad = fc.oneof(
    fc.jsonValue().map((params) => ({ type: "UnknownCommand", params })),
    pixel.map((value) => ({
      type: "SetPixels",
      params: { target, pixels: [{ ...value, x: value.x + 0.5 }] },
    })),
    pixel.map((value) => ({
      type: "SetPixels",
      params: { target, pixels: [value], unexpected: true },
    })),
  );
  const project = linkedProject();
  const history = new History(project);
  const before = serializeProject(project);
  fc.assert(
    fc.property(pixel, bad, (valid, malformed) => {
      const prefix = { type: "SetPixels", params: { target, pixels: [valid] } };
      expect(() => deserializeCommand(JSON.stringify(malformed))).toThrow();
      const batch = { type: "Batch", params: { commands: [prefix, malformed] } };
      expect(() => history.execute(JSON.parse(JSON.stringify(batch)))).toThrow();
      expect(serializeProject(project)).toBe(before);
      expect(history.undoCount).toBe(0);
    }),
    options,
  );
});
