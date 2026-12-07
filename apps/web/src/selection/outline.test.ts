import { createSelection, rectangleSelection } from "@dottery/core/selection";
import { expect, test } from "vitest";
import { selectionOutline } from "./outline.js";

test("selection outlines expose only boundary edges including holes", () => {
  const mask = rectangleSelection(3, 3, { x: 0, y: 0, width: 3, height: 3 });
  mask.data[0] = (mask.data[0] as number) & ~(1 << 4);
  expect([...selectionOutline(mask).data]).toEqual([9, 5, 3, 10, 0, 10, 12, 5, 6]);
});

test("empty and single-cell selections have deterministic compact edge planes", () => {
  expect([...selectionOutline(createSelection(2, 2)).data]).toEqual([0, 0, 0, 0]);
  expect([...selectionOutline(createSelection(1, 1, true)).data]).toEqual([15]);
  const invalid = createSelection(1, 1);
  invalid.data[0] = 255;
  expect(() => selectionOutline(invalid)).toThrow();
});
