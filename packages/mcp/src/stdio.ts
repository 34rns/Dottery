import { DEFAULT_REFERENCE_ASSET_BYTES } from "@dottery/core";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { parseMcpArgs } from "./cli.js";
import { createMcpServer } from "./server.js";

export async function runMcp(args: string[]): Promise<void> {
  if (args.length === 1 && args[0] === "--help") {
    process.stderr.write(
      "Dottery MCP stdio: [--daemon-url http://127.0.0.1:7433] [--config path] [--name mcp]\nStart the daemon first. stdout is reserved for MCP JSON-RPC.\n",
    );
    return;
  }
  const server = await createMcpServer(parseMcpArgs(args));
  // A full reference upload is base64 on stdio, with room for its JSON-RPC envelope.
  const maxBufferSize = 4 * Math.ceil(DEFAULT_REFERENCE_ASSET_BYTES / 3) + 64 * 1024;
  await server.connect(new StdioServerTransport(process.stdin, process.stdout, { maxBufferSize }));
  const stop = () => void server.close();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
