import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, test } from "vitest";
import { createMcpServer } from "../../../../packages/mcp/src/index.js";
import { shortcutActions } from "../shortcuts/registry.js";
import { runAction, shortcutIntents, type UIActionId, uiActionRegistry } from "./registry.js";

test("registered editor actions match actual MCP tools and apply_operations descriptors", async () => {
  const directory = await mkdtemp(join(tmpdir(), "dottery-web-actions-"));
  const client = new Client({ name: "dottery-editor-parity", version: "1" });
  try {
    const configPath = join(directory, "auth.json");
    await writeFile(configPath, JSON.stringify({ token: "0".repeat(64) }));
    const server = await createMcpServer({ configPath });
    const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
    const { tools, nextCursor } = await client.listTools();
    expect(nextCursor).toBeUndefined();
    const advertised = new Map(tools.map((tool) => [tool.name, tool]));
    const raw = advertised.get("dottery_apply_operations");
    const operation = raw?.inputSchema.properties?.operations as
      | { items?: { properties?: { type?: { enum?: readonly string[] } } } }
      | undefined;
    const exposed = operation?.items?.properties?.type?.enum;
    expect(exposed).toBeDefined();
    const missing: string[] = [];
    for (const [id, action] of Object.entries(uiActionRegistry)) {
      if (action.kind === "mcp") {
        for (const tool of action.tools) {
          if (!advertised.has(`dottery_${tool}`)) missing.push(`${id}: dottery_${tool}`);
        }
      } else if (action.kind === "command" && !exposed?.includes(action.command)) {
        missing.push(`${id}: apply_operations does not accept ${action.command}`);
      }
    }
    expect(missing).toEqual([]);
  } finally {
    await client.close();
    await rm(directory, { force: true, recursive: true });
  }
});

test("every remappable shortcut reaches a registered action, and dispatch rejects unknown ids", () => {
  expect(Object.keys(shortcutIntents).sort()).toEqual([...shortcutActions].sort());
  for (const action of shortcutActions) {
    const id = shortcutIntents[action];
    expect(runAction(id, () => action)).toBe(action);
  }
  expect(() => runAction("missing" as UIActionId, () => null)).toThrow(/unregistered/i);
});

test("AI review commands are not registered as generic editor actions", () => {
  for (const id of ["RestoreProject", "PromoteVariant"] as const) {
    expect(uiActionRegistry).not.toHaveProperty(id);
    expect(() => runAction(id, () => null)).toThrow(`Unregistered editor action: ${id}`);
  }
  expect(uiActionRegistry.aiRestoreSnapshot).toEqual({ kind: "mcp", tools: ["restore_snapshot"] });
});

test("browser-only controls require an explicit parity exception", () => {
  const browserOnly = Object.entries(uiActionRegistry).filter(
    ([, action]) => action.kind === "browser",
  );
  expect(browserOnly.map(([id]) => id).sort()).toEqual([
    "aiDecideCheckpoint",
    "aiDecideProposal",
    "aiProposalPreview",
    "aiResume",
    "aiReview",
    "aiReviewSettings",
    "aiStop",
    "cancelFloating",
    "canvasFocus",
    "canvasPinView",
    "closeDialog",
    "connection",
    "copyExportPng",
    "copySetup",
    "dismissError",
    "drawingContext",
    "exportReplay",
    "inbox",
    "menu",
    "mode",
    "paletteView",
    "panels",
    "preferences",
    "preview",
    "recovery",
    "referenceGrid",
    "referenceView",
    "replay",
    "restoreReplayRevision",
    "settingsDialog",
    "sheetView",
    "tileView",
    "timelineView",
    "tour",
    "watch",
    "welcome",
  ]);
});
