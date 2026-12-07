import { serializeProject } from "@dottery/core";
import { renderFrames } from "@dottery/core/formats";
import { expect, test } from "vitest";
import { createColorTestProject, createDemoProject } from "./demo.js";

test("the original sample composes without modifying its factory-created project", () => {
  const project = createDemoProject();
  const before = serializeProject(project);
  const image = renderFrames(project, "sample-sprite", { frames: [0] })[0]?.image;
  if (!image) throw new Error("Missing demo image");
  expect(image.width).toBe(16);
  expect(image.height).toBe(16);
  expect([...image.data.subarray((1 * 16 + 6) * 4, (1 * 16 + 7) * 4)]).toEqual([54, 90, 90, 255]);
  expect(serializeProject(project)).toBe(before);
  image.data.fill(255);
  expect(serializeProject(project)).toBe(before);
});

test("color references have literal opaque and alpha pixels in independently owned projects", () => {
  const first = createColorTestProject();
  const second = createColorTestProject(true);
  const firstImage = renderFrames(first, "sample-sprite", { frames: [0] })[0]?.image;
  const alphaImage = renderFrames(second, "sample-sprite", { frames: [0] })[0]?.image;
  if (!firstImage || !alphaImage) throw new Error("Missing reference image");
  const pixels = firstImage.data;
  const alpha = alphaImage.data;
  expect([...pixels.subarray(0, 8)]).toEqual([255, 0, 0, 255, 0, 255, 0, 255]);
  expect([...pixels.subarray(-4)]).toEqual([64, 32, 16, 255]);
  expect([...alpha.subarray(0, 8)]).toEqual([0, 0, 0, 0, 255, 0, 0, 128]);
  expect(serializeProject(first)).not.toBe(serializeProject(second));
});
