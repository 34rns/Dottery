import { createCommand } from "../commands/registry.js";
import {
  type CelTarget,
  type CommandData,
  serializeBuffer,
  targetSchema,
} from "../commands/schemas.js";
import { isLocked } from "../commands/target.js";
import { createIndexedBuffer, createRgbaBuffer } from "../model/factories.js";
import {
  type PixelBuffer,
  type Project,
  pixelBufferSchema,
  projectSchema,
} from "../model/schemas.js";

export type HelperEdit = { command: CommandData; summary: Record<string, unknown> };

export function resolveHelperTarget(
  project: Project,
  input: CelTarget,
  options: { allowMissing?: boolean } = {},
) {
  projectSchema.parse(project);
  const target = targetSchema.parse(input);
  const sprite = project.sprites.find((item) => item.id === target.spriteId);
  const layer = sprite?.layers.find((item) => item.id === target.layerId);
  if (!sprite || !layer || layer.type !== "image")
    throw new Error("Helper target must reference an existing image layer");
  if (!sprite.frames[target.frameIndex]) throw new Error("Helper target frame does not exist");
  const cel = sprite.cels.find(
    (item) => item.layerId === layer.id && item.frameIndex === target.frameIndex,
  );
  if (!cel && !options.allowMissing) throw new Error("Helper target cel does not exist");
  const palette = project.palettes.find((item) => item.id === sprite.paletteId);
  if (!palette) throw new Error("Helper palette does not exist");
  const buffer =
    cel?.buffer ??
    (sprite.colorMode === "indexed"
      ? createIndexedBuffer(sprite.width, sprite.height)
      : createRgbaBuffer(sprite.width, sprite.height));
  return { sprite, layer, cel, buffer, palette };
}

export function finishPixels(
  project: Project,
  target: CelTarget,
  before: PixelBuffer,
  after: PixelBuffer,
  summary: Record<string, unknown> = {},
): HelperEdit {
  const resolved = resolveHelperTarget(project, target, { allowMissing: true });
  pixelBufferSchema.parse(before);
  pixelBufferSchema.parse(after);
  if (
    before.colorMode !== after.colorMode ||
    before.width !== after.width ||
    before.height !== after.height ||
    resolved.buffer.colorMode !== after.colorMode ||
    resolved.buffer.width !== after.width ||
    resolved.buffer.height !== after.height
  )
    throw new Error("Helper pixel modes and dimensions must match the target");
  const pixels = [];
  const stride = after.colorMode === "rgba" ? 4 : 1;
  for (let index = 0; index < after.width * after.height; index++) {
    const offset = index * stride;
    let equal = true;
    for (let channel = 0; channel < stride; channel++)
      if (before.data[offset + channel] !== after.data[offset + channel]) equal = false;
    if (equal) continue;
    if (pixels.length === 65536)
      throw new Error("Helper exceeds 65536 changed pixels; use a smaller region");
    const color =
      after.colorMode === "indexed"
        ? (after.data[index] as number)
        : {
            r: after.data[offset] as number,
            g: after.data[offset + 1] as number,
            b: after.data[offset + 2] as number,
            a: after.data[offset + 3] as number,
          };
    pixels.push({ x: index % after.width, y: Math.floor(index / after.width), color });
  }
  const commands: CommandData[] = [];
  if (pixels.length) {
    if (
      isLocked(resolved.sprite, target.layerId) ||
      resolved.sprite.cels.some(
        (cel) => cel.buffer.data === resolved.buffer.data && isLocked(resolved.sprite, cel.layerId),
      )
    )
      throw new Error("Helper target layer is locked");
    if (!resolved.cel)
      commands.push({ type: "SetCel", params: { target, buffer: serializeBuffer(before) } });
    commands.push({ type: "SetPixels", params: { target, pixels } });
  }
  const command = createCommand(
    commands.length === 1 ? commands[0] : { type: "Batch", params: { commands } },
  );
  return {
    command: { type: command.type, params: command.params } as CommandData,
    summary: { ...summary, changedPixels: pixels.length },
  };
}
