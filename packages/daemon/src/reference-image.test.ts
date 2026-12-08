import { MAX_REFERENCE_ASSET_BYTES } from "@dottery/core";
import { encodePng } from "@dottery/core/formats";
import { expect, test } from "vitest";
import { decodeReferenceImage } from "./reference-image.js";

test("the Node reference decoder preserves exact RGBA bytes from a PNG byte view", () => {
  const image = { width: 2, height: 1, data: new Uint8ClampedArray([8, 4, 2, 0, 10, 20, 30, 167]) };
  const input = Buffer.concat([Buffer.of(123), encodePng(image), Buffer.of(9)]).subarray(1, -1);
  expect(decodeReferenceImage(input)).toEqual(image);
});

test("the Node reference decoder rejects invalid image bytes", () => {
  expect(() => decodeReferenceImage(new Uint8Array([1, 2, 3, 4]))).toThrow(/PNG/i);
});

test("the Node reference decoder checks the reference byte limit before parsing the codec", () => {
  expect(() => decodeReferenceImage(new Uint8Array(MAX_REFERENCE_ASSET_BYTES + 1))).toThrow(
    /reference image.*64 MiB/i,
  );
});
