import {
  createCel,
  createIndexedBuffer,
  createLayer,
  createRgbaBuffer,
  createSprite,
  type Project,
} from "@dottery/core";
import {
  type CelTarget,
  type CommandData,
  createCommand,
  serializeBuffer,
} from "@dottery/core/commands";
import { encodeNative } from "@dottery/core/formats";

export function newSpriteAction(
  project: Project,
  paletteId: string,
  options: { name: string; width: number; height: number; colorMode: "rgba" | "indexed" },
): { command: CommandData; target: CelTarget } {
  const palette = project.palettes.find((entry) => entry.id === paletteId);
  if (!palette) throw new Error("Choose a palette before creating a sprite.");
  if (options.colorMode === "indexed" && palette.colors[0]?.a !== 0)
    throw new Error("An indexed sprite needs a shared palette with transparent entry zero.");
  const layer = createLayer({ name: "Artwork" });
  const buffer =
    options.colorMode === "indexed"
      ? createIndexedBuffer(options.width, options.height)
      : createRgbaBuffer(options.width, options.height);
  const sprite: Omit<ReturnType<typeof createSprite>, "tilemaps"> = createSprite({
    ...options,
    paletteId,
    layers: [layer],
    cels: [createCel({ layerId: layer.id, frameIndex: 0, buffer })],
  });
  const command: CommandData = {
    type: "AddSprite",
    params: {
      sprite: {
        ...sprite,
        cels: [{ layerId: layer.id, frameIndex: 0, x: 0, y: 0, buffer: serializeBuffer(buffer) }],
      },
    },
  };
  createCommand(command);
  return { command, target: { spriteId: sprite.id, layerId: layer.id, frameIndex: 0 } };
}

function nativeFilename(project: Project): string {
  const name =
    project.name
      // biome-ignore lint/suspicious/noControlCharactersInRegex: Download names must exclude control bytes.
      .replace(/[<>:"/\\|?*\u0000-\u001f]/gu, "_")
      .replace(/^[. ]+|[. ]+$/gu, "")
      .slice(0, 120) || "project";
  return `${name}.dottery`;
}

export function nativeProjectFile(project: Project): { filename: string; data: Uint8Array } {
  return { filename: nativeFilename(project), data: encodeNative(project) };
}

export function downloadNativeProject(project: Project, archive?: Blob): void {
  const url = URL.createObjectURL(
    archive ?? new Blob([new Uint8Array(encodeNative(project))], { type: "application/zip" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = nativeFilename(project);
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
