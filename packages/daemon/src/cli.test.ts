import { expect, test } from "vitest";
import { parseDaemonArgs } from "./cli.js";

test("CLI accepts only bounded loopback, port, config and exact origin flags", () => {
  expect(
    parseDaemonArgs([
      "--host",
      "::1",
      "--port",
      "7434",
      "--config",
      "test.json",
      "--origin",
      "http://127.0.0.1:5173",
    ]),
  ).toEqual({
    watchInbox: true,
    host: "::1",
    port: 7434,
    configPath: "test.json",
    allowedOrigins: ["http://127.0.0.1:5173"],
  });
  expect(parseDaemonArgs([])).toEqual({ watchInbox: true });
  for (const args of [
    ["--unknown"],
    ["--port"],
    ["--host", "0.0.0.0"],
    ["--port", "1e3"],
    ["--port", "-1"],
    ["--config", ""],
    ["--origin", "null"],
    ["--port", "7433", "--port", "7434"],
  ])
    expect(() => parseDaemonArgs(args)).toThrow();
});
