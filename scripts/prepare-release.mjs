import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, relative } from "node:path";
import { resolve as resolvePosix } from "node:path/posix";
import { fileURLToPath } from "node:url";

const repo = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, repo), "utf8");
const { name, version } = JSON.parse(await read("package.json"));
const registry = JSON.parse(await read("server.json"));
const releasePackage = JSON.parse(await read("dist/release/package.json"));
const tag = process.argv[2] ?? `v${version}`;
assert.match(
  version,
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u,
  "Expected a stable SemVer version",
);
assert.equal(tag, `v${version}`, "Tag and package version differ");
assert.equal(registry.version, version, "Update the registry server version");
assert.equal(registry.packages[0].version, version, "Update the registry npm version");
assert.equal(registry.packages[0].identifier, name);
assert.equal(releasePackage.name, name);
assert.equal(releasePackage.version, version);
assert.equal(releasePackage.mcpName, registry.name);
assert.ok(!releasePackage.private, "Expected a publishable package");

const changelog = (await read("CHANGELOG.md")).split(/^## /mu);
const section = changelog.find((entry) => entry.startsWith(`[${version}] - `));
assert.ok(section, `Add a dated [${version}] section to CHANGELOG.md`);
assert.match(section.split("\n")[0], /^\[[^\]]+\] - \d{4}-\d{2}-\d{2}\r?$/u);
const notes = (await read(`docs/releases/${version}.md`)).replace(
  /(!?)\[([^\]]+)\]\((\.\.?\/[^\s)]+)\)/gu,
  (_whole, image, alt, path) => {
    const file = resolvePosix("/docs/releases", path).slice(1);
    const url = image
      ? `https://raw.githubusercontent.com/34rns/Dottery/${tag}/${file}`
      : `https://github.com/34rns/Dottery/blob/${tag}/${file}`;
    return `${image}[${alt}](${url})`;
  },
);

const requireCore = createRequire(new URL("packages/core/package.json", repo));
const { zipSync } = requireCore("fflate");
const web = new URL("apps/web/dist/", repo);
const files = (await readdir(web, { recursive: true, withFileTypes: true }))
  .filter((item) => item.isFile())
  .map((item) => join(item.parentPath, item.name));
const webPath = fileURLToPath(web);
const entries = await Promise.all(
  files.map(async (path) => [relative(webPath, path).replaceAll("\\", "/"), await readFile(path)]),
);
assert.ok(
  entries.some(([path]) => path === "index.html"),
  "The production web build is missing",
);
entries.push(["LICENSE", await readFile(new URL("LICENSE", repo))]);
entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

const output = new URL(`dist/release-assets/${tag}/`, repo);
const tarball = `${name}-${version}.tgz`;
const webZip = `${name}-web-${version}.zip`;
await mkdir(output, { recursive: true });
await Promise.all([
  copyFile(new URL(tarball, repo), new URL(tarball, output)),
  writeFile(
    new URL(webZip, output),
    zipSync(Object.fromEntries(entries), { level: 6, mtime: new Date(2000, 0, 1) }),
  ),
  writeFile(
    new URL("NOTES.md", output),
    `${notes.trim()}\n\n## Changes in ${version}\n\n${section.slice(section.indexOf("\n")).trim()}\n`,
  ),
]);
const hashes = await Promise.all(
  [tarball, webZip].map(async (file) => {
    const bytes = await readFile(new URL(file, output));
    return `${createHash("sha256").update(bytes).digest("hex")}  ${file}`;
  }),
);
await writeFile(new URL("SHA256SUMS", output), `${hashes.join("\n")}\n`);
console.log(
  `Prepared ${tag}: ${tarball}, ${webZip}, SHA256SUMS and NOTES.md in dist/release-assets/${tag}/.`,
);
