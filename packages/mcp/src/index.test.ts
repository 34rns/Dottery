import { expect, test } from "vitest";
import * as mcp from "./index.js";

test("MCP exposes a semantic version through its public entry", () => {
  expect(mcp).toHaveProperty("version", expect.stringMatching(/^\d+\.\d+\.\d+$/));
});
