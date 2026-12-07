import { describe, expect, it } from "vitest";
import { createRgbaBuffer } from "../model/factories.js";
import { serializeProject } from "../model/serialization.js";
import { cel, fixture, serialized, sprite, stage } from "./test-utils.js";

describe("cel staging", () => {
  it("promotes the first surviving link and retains each independent offset", () => {
    const result = stage(fixture(), {
      type: "DeleteCel",
      params: { target: { spriteId: "sprite", layerId: "a", frameIndex: 0 } },
    });
    expect(cel(result, "a", 1).linkedTo).toBeUndefined();
    expect(cel(result, "b", 2).linkedTo).toEqual({ layerId: "a", frameIndex: 1 });
    expect(cel(result, "b", 2).buffer).toBe(cel(result, "a", 1).buffer);
    expect(sprite(result).cels.map(({ x, y }) => [x, y])).toEqual([
      [3, -1],
      [1, 2],
    ]);
    expect([...cel(result, "a", 1).buffer.data]).toEqual([255, 0, 0, 255, 0, 0, 0, 0]);
  });

  it("SetCel rebinds an owner's dependents and retains existing offsets", () => {
    const result = stage(fixture(), {
      type: "SetCel",
      params: {
        target: { spriteId: "sprite", layerId: "a", frameIndex: 0 },
        buffer: serialized(createRgbaBuffer(1, 1, Uint8ClampedArray.from([1, 2, 3, 4]))),
      },
    });
    expect([...cel(result, "b", 2).buffer.data]).toEqual([1, 2, 3, 4]);
    expect(cel(result, "b", 2).buffer).toBe(cel(result, "a", 0).buffer);
    expect([cel(result, "a", 0).x, cel(result, "a", 0).y]).toEqual([-2, 1]);
    expect([cel(result, "b", 2).x, cel(result, "b", 2).y]).toEqual([1, 2]);
  });

  it("replacing a link detaches only that cel; a newly created cel defaults to zero", () => {
    let result = stage(fixture(), {
      type: "SetCel",
      params: {
        target: { spriteId: "sprite", layerId: "a", frameIndex: 1 },
        buffer: serialized(createRgbaBuffer(1, 1)),
      },
    });
    expect(cel(result, "a", 1).linkedTo).toBeUndefined();
    expect(cel(result, "b", 2).linkedTo).toEqual({ layerId: "a", frameIndex: 0 });
    result = stage(result, {
      type: "SetCel",
      params: {
        target: { spriteId: "sprite", layerId: "b", frameIndex: 1 },
        buffer: serialized(createRgbaBuffer(1, 1)),
      },
    });
    expect([cel(result, "b", 1).x, cel(result, "b", 1).y]).toEqual([0, 0]);
  });

  it("LinkCel replacing an owner first promotes surviving old dependents", () => {
    const result = stage(fixture(), {
      type: "LinkCel",
      params: {
        target: { spriteId: "sprite", layerId: "a", frameIndex: 0 },
        source: { layerId: "b", frameIndex: 2 },
      },
    });
    expect(cel(result, "a", 1).linkedTo).toBeUndefined();
    expect(cel(result, "a", 0).linkedTo).toEqual({ layerId: "a", frameIndex: 1 });
    expect(cel(result, "b", 2).linkedTo).toEqual({ layerId: "a", frameIndex: 1 });
    expect([cel(result, "a", 0).x, cel(result, "a", 0).y]).toEqual([1, 2]);
  });

  it("links canonicalize the owner while defaulting to the selected source offset", () => {
    const result = stage(fixture(), {
      type: "LinkCel",
      params: {
        target: { spriteId: "sprite", layerId: "b", frameIndex: 0 },
        source: { layerId: "a", frameIndex: 1 },
        y: 9,
      },
    });
    expect(cel(result, "b", 0).linkedTo).toEqual({ layerId: "a", frameIndex: 0 });
    expect([cel(result, "b", 0).x, cel(result, "b", 0).y]).toEqual([3, 9]);
  });

  it("unlink copies bytes and move changes only the addressed offset", () => {
    const result = stage(fixture(), {
      type: "UnlinkCel",
      params: { target: { spriteId: "sprite", layerId: "a", frameIndex: 1 } },
    });
    expect(cel(result, "a", 1).buffer.data).not.toBe(cel(result, "a", 0).buffer.data);
    expect([...cel(result, "a", 1).buffer.data]).toEqual([...cel(result, "a", 0).buffer.data]);
    const moved = stage(result, {
      type: "MoveCel",
      params: { target: { spriteId: "sprite", layerId: "b", frameIndex: 2 }, x: -5, y: 8 },
    });
    expect([cel(moved, "b", 2).x, cel(moved, "b", 2).y]).toEqual([-5, 8]);
    expect([cel(moved, "a", 0).x, cel(moved, "a", 0).y]).toEqual([-2, 1]);
    expect(
      stage(moved, {
        type: "UnlinkCel",
        params: { target: { spriteId: "sprite", layerId: "a", frameIndex: 0 } },
      }),
    ).toEqual(moved);
  });

  it("rejects missing targets/sources and leaves the caller document unchanged", () => {
    const original = fixture();
    const before = serializeProject(original);
    expect(() =>
      stage(original, {
        type: "MoveCel",
        params: { target: { spriteId: "sprite", layerId: "b", frameIndex: 0 }, x: 0, y: 0 },
      }),
    ).toThrow();
    expect(() =>
      stage(original, {
        type: "LinkCel",
        params: {
          target: { spriteId: "sprite", layerId: "b", frameIndex: 0 },
          source: { layerId: "a", frameIndex: 9 },
        },
      }),
    ).toThrow();
    expect(() =>
      stage(original, {
        type: "LinkCel",
        params: {
          target: { spriteId: "sprite", layerId: "a", frameIndex: 0 },
          source: { layerId: "a", frameIndex: 0 },
        },
      }),
    ).toThrow();
    expect(serializeProject(original)).toBe(before);
  });
});
