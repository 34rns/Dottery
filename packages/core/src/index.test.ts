import { expect, test } from "vitest";
import * as core from "./index.js";

test("core exposes a semantic version through its public entry", () => {
  expect(core).toHaveProperty("version", expect.stringMatching(/^\d+\.\d+\.\d+$/));
});
