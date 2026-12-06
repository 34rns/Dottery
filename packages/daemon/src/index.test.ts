import { expect, test } from "vitest";
import * as daemon from "./index.js";

test("daemon exposes a semantic version through its public entry", () => {
  expect(daemon).toHaveProperty("version", expect.stringMatching(/^\d+\.\d+\.\d+$/));
});
