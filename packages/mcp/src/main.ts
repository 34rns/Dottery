import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { parseMcpArgs } from "./cli.js";
import { createMcpServer } from "./server.js";

try {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--help") {
    process.stderr.write(
      "Dottery MCP stdio: node packages/mcp/dist/main.js [--daemon-url http://127.0.0.1:7433] [--config path] [--name mcp]\nStart the daemon first. stdout is reserved for MCP JSON-RPC.\n",
    );
  } else {
    const server = await createMcpServer(parseMcpArgs(args));
    const transport = new StdioServerTransport();
    await server.connect(transport);
    const stop = () => void server.close();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  }
} catch {
  process.stderr.write(
    "Dottery MCP failed to start. Check --daemon-url (HTTP loopback), --config (existing daemon auth file), and --name (letters/digits/._- only).\n",
  );
  process.exitCode = 1;
}
