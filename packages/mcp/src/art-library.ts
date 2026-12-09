import { readFile } from "node:fs/promises";
import { getStylePreset, stylePresetIds } from "@dottery/core";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export const artGuideNames = {
  "pixel-fundamentals": "Pixel fundamentals",
  color: "Color and palettes",
  "lighting-and-form": "Lighting, form, and materials",
  "character-design": "Character design",
  "creatures-props-environment": "Creatures, props, and environments",
  vfx: "Pixel effects",
  animation: "Pixel animation",
  "isometric-and-perspective": "Isometric and perspective",
} as const;

async function readGuide(slug: keyof typeof artGuideNames) {
  const packaged = new URL(`../art-knowledge/${slug}.md`, import.meta.url);
  try {
    return await readFile(packaged, "utf8");
  } catch (cause) {
    if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
    return readFile(new URL(`../../../docs/art-knowledge/${slug}.md`, import.meta.url), "utf8");
  }
}

export function registerArtLibrary(server: McpServer): void {
  for (const slug of Object.keys(artGuideNames) as (keyof typeof artGuideNames)[]) {
    const title = artGuideNames[slug];
    server.registerResource(
      title,
      `dottery://art-knowledge/${slug}`,
      { mimeType: "text/markdown" },
      async (uri) => ({
        contents: [{ uri: uri.href, mimeType: "text/markdown", text: await readGuide(slug) }],
      }),
    );
  }
  for (const id of stylePresetIds) {
    server.registerResource(
      id,
      `dottery://style-presets/${id}`,
      {
        mimeType: "application/json",
        description: "Validated StyleBible template and practical constraints",
      },
      (uri) => ({
        contents: [
          { uri: uri.href, mimeType: "application/json", text: JSON.stringify(getStylePreset(id)) },
        ],
      }),
    );
  }
}
