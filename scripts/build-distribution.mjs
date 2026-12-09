import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { rolldown } from "rolldown";

const stage = "dist/release";
const json = async (path) => JSON.parse(await readFile(path, "utf8"));
const root = await json("package.json");
const registry = await json("server.json");
const repository = "https://github.com/34rns/Dottery";
const readme = (await readFile("README.md", "utf8")).replace(
  /(?:\]\(([^\s)]+)\)|(?:src|href)="([^"]+)")/g,
  (match, markdown, html) => {
    const path = markdown ?? html;
    if (/^(?:[\w+.-]+:|[/#])/u.test(path)) return match;
    const url = /\.(?:png|gif|svg|webp)$/i.test(path)
      ? `https://raw.githubusercontent.com/34rns/Dottery/main/${path}`
      : `${repository}/${path.endsWith("/") ? "tree" : "blob"}/main/${path}`;
    return match.replace(path, url);
  },
);
const dependencies = {};
for (const name of ["core", "daemon", "mcp", "cli"]) {
  const manifest = await json(`packages/${name}/package.json`);
  for (const [dependency, version] of Object.entries(manifest.dependencies)) {
    if (version.startsWith("workspace:")) continue;
    if (dependencies[dependency] && dependencies[dependency] !== version)
      throw new Error(`Launcher dependency versions disagree: ${dependency}`);
    dependencies[dependency] = version;
  }
}

await rm(stage, { recursive: true, force: true });
await mkdir(`${stage}/samples`, { recursive: true });
const bundle = await rolldown({
  input: "scripts/dottery.mjs",
  platform: "node",
  external: (id) =>
    Object.keys(dependencies).some((name) => id === name || id.startsWith(`${name}/`)),
});
try {
  await bundle.write({
    format: "es",
    file: `${stage}/dist/bin/dottery.mjs`,
    codeSplitting: false,
  });
} finally {
  await bundle.close();
}
await Promise.all([
  cp("apps/web/dist", `${stage}/dist/web`, { recursive: true }),
  ...["README.md", "courier.dottery", "courier-walk.gif"].map((name) =>
    copyFile(`samples/${name}`, `${stage}/samples/${name}`),
  ),
  copyFile("packages/mcp/SKILL.md", `${stage}/dist/SKILL.md`),
  cp("docs/art-knowledge", `${stage}/dist/art-knowledge`, { recursive: true }),
  writeFile(`${stage}/README.md`, readme),
  copyFile("LICENSE", `${stage}/LICENSE`),
  writeFile(
    `${stage}/package.json`,
    `${JSON.stringify(
      {
        name: root.name,
        version: root.version,
        description:
          "Free local pixel art editor, sprite sheet maker, CLI, and MCP server for manual and AI-assisted editing.",
        keywords: [
          "pixel-art",
          "pixel-art-editor",
          "sprite-editor",
          "spritesheet",
          "mcp",
          "mcp-server",
          "model-context-protocol",
          "ai",
          "gamedev",
          "aseprite-alternative",
        ],
        repository: { type: "git", url: `git+${repository}.git` },
        homepage: `${repository}#readme`,
        bugs: { url: `${repository}/issues` },
        mcpName: registry.name,
        type: "module",
        license: root.license,
        engines: root.engines,
        bin: { dottery: "dist/bin/dottery.mjs" },
        files: ["dist", "samples"],
        dependencies,
      },
      null,
      2,
    )}\n`,
  ),
]);
