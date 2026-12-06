import { expect, test } from "vitest";
import * as cli from "./index.js";

test("CLI exposes a semantic version through its public entry", () => {
  expect(cli).toHaveProperty("version", expect.stringMatching(/^\d+\.\d+\.\d+$/));
});
