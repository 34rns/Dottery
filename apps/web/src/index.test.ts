import { expect, test } from "vitest";
import * as web from "./index.js";

test("web exposes a semantic version through its public entry", () => {
  expect(web).toHaveProperty("version", expect.stringMatching(/^\d+\.\d+\.\d+$/));
});
