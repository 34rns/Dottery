import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const launcher = resolve(process.argv[2] ?? "scripts/dottery.mjs");
const dir = await mkdtemp(join(tmpdir(), "dottery-doctor-"));
const port = createServer();
const config = join(dir, "config", "daemon.json");
const inbox = join(dir, "inbox");
const token = "ab".repeat(32);
const doctor = (...args) =>
  spawnSync(process.execPath, [launcher, "doctor", "--config", config, ...args], {
    cwd: dir,
    encoding: "utf8",
    timeout: 10000,
  });

try {
  const help = doctor("--help");
  assert.equal(help.status, 0, help.stderr);
  assert.match(help.stdout, /Usage: dottery doctor/);

  const before = doctor("--daemon-port", "0");
  assert.equal(before.status, 0, `${before.stdout}\n${before.stderr}`);
  assert.match(before.stdout, /Node|MCP setup/);
  assert.match(before.stdout, /first start/);
  await assert.rejects(access(config), { code: "ENOENT" });

  await mkdir(join(dir, "config"));
  await mkdir(inbox);
  await writeFile(config, JSON.stringify({ token, inboxPath: inbox }));
  const configured = doctor("--daemon-port", "0");
  assert.equal(configured.status, 0, `${configured.stdout}\n${configured.stderr}`);
  assert.match(configured.stdout, /Inbox: readable/);
  assert.ok(!`${configured.stdout}${configured.stderr}`.includes(token));

  await new Promise((done) => port.listen(0, "127.0.0.1", done));
  const occupied = doctor("--daemon-port", String(port.address().port));
  assert.equal(occupied.status, 1);
  assert.match(occupied.stdout, /in use/i);

  await writeFile(config, JSON.stringify({ token, inboxPath: config }));
  assert.match(doctor("--daemon-port", "0").stdout, /Inbox: .*not a directory/);
  assert.equal(doctor("--daemon-port", "65536").status, 2);
  await writeFile(config, `INVALID JSON ${token}`);
  const invalid = doctor("--daemon-port", "0");
  assert.equal(invalid.status, 1);
  assert.match(invalid.stdout, /Config: .*invalid/i);
  assert.ok(!`${invalid.stdout}${invalid.stderr}`.includes(token));
  console.log(
    "Doctor: help, new and existing config, private diagnostics, occupied port, and invalid inputs verified.",
  );
} finally {
  if (port.listening) await new Promise((done) => port.close(done));
  await rm(dir, { recursive: true, force: true });
}
