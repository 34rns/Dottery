import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { z } from "zod";
import { type ConnectionOptions, DaemonClient } from "./daemon-client.js";
import { compactToolError } from "./errors.js";
import { registerTools } from "./tools.js";

export interface McpOptions extends ConnectionOptions {
  clientName?: string;
}

class DotteryMcpServer extends McpServer {
  constructor(private readonly origin: string) {
    super(
      { name: "dottery-mcp-server", version: "0.0.0" },
      {
        instructions:
          "Use explicit project/sprite/layer IDs from Dottery tools. Integer cel-local edit coordinates only. Inspect get_sprite_info first; read dottery://playbook and the sprite palette resource. Workflow prompts are draw_character, draw_tile, animate_walk_cycle, fix_my_sprite. Verify artwork with render_preview and get_region_text after each major edit. Edits use shared daemon history; apply_operations batches atomically. Inspect current state before retrying an uncertain edit.",
      },
    );
  }

  override async connect(transport: Transport): Promise<void> {
    const send = transport.send.bind(transport);
    // SDK schema validation precedes tool callbacks; bound its failures at the public transport boundary.
    transport.send = async (message, options) => {
      if ("error" in message) {
        return send(
          {
            jsonrpc: "2.0",
            id: message.id,
            error: {
              code: message.error.code,
              message: `${this.origin}: ${message.error.message.slice(0, 512)}`,
            },
          },
          options,
        );
      }
      if ("result" in message && message.result.isError === true) {
        const parsed = z
          .object({ content: z.array(z.object({ type: z.literal("text"), text: z.string() })) })
          .safeParse(message.result);
        const detail = parsed.success
          ? (parsed.data.content[0]?.text ?? "Tool failed")
          : "Tool failed; check the input";
        return send({ ...message, result: compactToolError(this.origin, detail) }, options);
      }
      return send(message, options);
    };
    await super.connect(transport);
  }
}
export async function createMcpServer(options: McpOptions = {}): Promise<McpServer> {
  const name = z
    .string()
    .regex(
      /^[A-Za-z0-9._-]{1,96}$/,
      "Use 1..96 letters, digits, dots, underscores or hyphens for --name",
    )
    .parse(options.clientName ?? "mcp");
  const client = await DaemonClient.connect(options);
  const server = new DotteryMcpServer(`ai:${name}`);
  registerTools(server, client, `ai:${name}`);
  return server;
}
