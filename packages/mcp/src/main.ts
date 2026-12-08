import { runMcp } from "./stdio.js";

try {
  await runMcp(process.argv.slice(2));
} catch {
  process.stderr.write(
    "Dottery MCP failed to start. Check --daemon-url (HTTP loopback), --config (existing daemon auth file), and --name (letters/digits/._- only).\n",
  );
  process.exitCode = 1;
}
