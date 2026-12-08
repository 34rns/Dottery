import { expect, test } from "vitest";
import * as api from "./index.js";

test("CLI parses only unique explicit daemon/config/name arguments", () => {
  expect(api).toHaveProperty("parseMcpArgs");
  expect(api.parseMcpArgs([])).toEqual({});
  expect(
    api.parseMcpArgs([
      "--daemon-url",
      "http://127.0.0.1:7434",
      "--config",
      "test.json",
      "--name",
      "pixel-agent",
    ]),
  ).toEqual({
    daemonUrl: "http://127.0.0.1:7434",
    configPath: "test.json",
    clientName: "pixel-agent",
  });
  for (const args of [
    ["--token", "private"],
    ["--config"],
    ["--name", ""],
    ["--name", "a", "--name", "b"],
    ["oops"],
  ])
    expect(() => api.parseMcpArgs(args)).toThrow();
});
