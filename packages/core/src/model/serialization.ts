import { z } from "zod";
import { decodeBase64, encodeBase64 } from "./base64.js";
import {
  type Cel,
  celFields,
  celKey,
  celLinkSchema,
  colorModeSchema,
  dimensionSchema,
  MAX_BUFFER_BYTES,
  type PixelBuffer,
  type Project,
  projectBaseSchema,
  projectSchema,
  spriteBaseSchema,
} from "./schemas.js";

const snapshotBufferSchema = z.strictObject({
  colorMode: colorModeSchema,
  width: dimensionSchema,
  height: dimensionSchema,
  encoding: z.literal("base64"),
  data: z.string().max(Math.ceil(MAX_BUFFER_BYTES / 3) * 4),
});
const snapshotCelSchema = z.union([
  z.strictObject({ ...celFields, buffer: snapshotBufferSchema }),
  z.strictObject({ ...celFields, linkedTo: celLinkSchema }),
]);
export const projectSnapshotSchema = projectBaseSchema.extend({
  sprites: z.array(spriteBaseSchema.extend({ cels: z.array(snapshotCelSchema) })),
});
export type ProjectSnapshot = z.infer<typeof projectSnapshotSchema>;

export function serializeProject(project: Project): string {
  const parsed = projectSchema.parse(project);
  const snapshot: ProjectSnapshot = {
    ...parsed,
    sprites: parsed.sprites.map((sprite) => ({
      ...sprite,
      cels: sprite.cels.map((cel) => {
        const fields = { layerId: cel.layerId, frameIndex: cel.frameIndex, x: cel.x, y: cel.y };
        return cel.linkedTo
          ? { ...fields, linkedTo: cel.linkedTo }
          : {
              ...fields,
              buffer: {
                ...cel.buffer,
                encoding: "base64" as const,
                data: encodeBase64(cel.buffer.data),
              },
            };
      }),
    })),
  };
  return JSON.stringify(snapshot);
}

export function deserializeProject(text: string): Project {
  const snapshot = projectSnapshotSchema.parse(JSON.parse(text));
  const sprites = snapshot.sprites.map((sprite) => {
    const owners = new Map<string, Cel>();
    for (const cel of sprite.cels) {
      if (!("buffer" in cel)) continue;
      const { buffer } = cel;
      const bytes = decodeBase64(
        buffer.data,
        buffer.width * buffer.height * (buffer.colorMode === "rgba" ? 4 : 1),
      );
      const runtimeBuffer: PixelBuffer =
        buffer.colorMode === "rgba"
          ? {
              colorMode: "rgba",
              width: buffer.width,
              height: buffer.height,
              data: new Uint8ClampedArray(bytes),
            }
          : { colorMode: "indexed", width: buffer.width, height: buffer.height, data: bytes };
      owners.set(celKey(cel), {
        layerId: cel.layerId,
        frameIndex: cel.frameIndex,
        x: cel.x,
        y: cel.y,
        buffer: runtimeBuffer,
      });
    }
    const cels = sprite.cels.map((cel): Cel => {
      const owner = owners.get(celKey("linkedTo" in cel ? cel.linkedTo : cel));
      if (!owner) throw new Error("Snapshot cel references a missing owning cel");
      return "linkedTo" in cel ? { ...cel, buffer: owner.buffer } : { ...owner };
    });
    return { ...sprite, cels };
  });
  return projectSchema.parse({ ...snapshot, sprites });
}
