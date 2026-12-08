import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMcpServer } from "../packages/mcp/dist/index.js";

const require = createRequire(new URL("../packages/mcp/package.json", import.meta.url));
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { InMemoryTransport } = require("@modelcontextprotocol/sdk/inMemory.js");
const { AjvJsonSchemaValidator } = require("@modelcontextprotocol/sdk/validation/ajv");

const contract = new URL("../docs/MCP_TOOLS.md", import.meta.url);
const reference = new URL("../docs/MCP_SCHEMAS.json", import.meta.url);
const rows = (await readFile(contract, "utf8")).split("\n");
const documented = new Map();
for (const row of rows) {
  const name = /^\| `(dottery_[a-z_]+)` \|/.exec(row)?.[1];
  if (!name) continue;
  const example = /\|\s*`(\{[^`]*\})`\s*\|/.exec(row)?.[1];
  assert.ok(example && !documented.has(name), `Missing example or duplicate entry: ${name}`);
  documented.set(name, JSON.parse(example));
}

const directory = await mkdtemp(join(tmpdir(), "dottery-schema-check-"));
const client = new Client({ name: "dottery-schema-check", version: "1" });
try {
  // Discovery only: the bridge needs a valid-shaped config but does not contact a daemon here.
  const configPath = join(directory, "auth.json");
  await writeFile(configPath, JSON.stringify({ token: "0".repeat(64) }));
  const server = await createMcpServer({ configPath });
  const [serverTransport, clientTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  const { tools, nextCursor } = await client.listTools();
  assert.equal(nextCursor, undefined);
  assert.deepEqual(tools.map(({ name }) => name).sort(), [...documented.keys()].sort());
  const validator = new AjvJsonSchemaValidator();
  for (const { name, inputSchema } of tools) {
    const result = validator.getValidator(inputSchema)(documented.get(name));
    assert.ok(result.valid, `${name}: ${result.errorMessage}`);
  }
  const specs = Object.fromEntries(
    tools
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ name, inputSchema, outputSchema }) => [
        name,
        outputSchema === undefined ? { inputSchema } : { inputSchema, outputSchema },
      ]),
  );
  if (process.argv.includes("--write")) {
    await writeFile(reference, `${JSON.stringify(specs, null, 2)}\n`);
  } else {
    assert.deepEqual(specs, JSON.parse(await readFile(reference, "utf8")));
  }
  process.stdout.write(`Verified ${tools.length} live MCP tool schemas and documented examples.\n`);
} finally {
  await client.close();
  await rm(directory, { recursive: true, force: true });
}
