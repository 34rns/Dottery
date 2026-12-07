#!/usr/bin/env node
import { runCli } from "./export.js";

try {
  process.stdout.write(await runCli(process.argv.slice(2)));
} catch (error) {
  process.stderr.write(`Dottery: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
