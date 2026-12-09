import { z } from "zod";
import { decodeBase64 } from "../model/base64.js";
import { refImageSchema } from "../model/reference.js";
import {
  artBriefSchema,
  blendModeSchema,
  canvasPinSchema,
  colorModeSchema,
  dimensionSchema,
  idSchema,
  layerSchema,
  MAX_BUFFER_BYTES,
  spriteBaseSchema,
  styleBibleSchema,
  tagSchema,
} from "../model/schemas.js";
import { projectSnapshotSchema, serializedReferenceAssetSchema } from "../model/serialization.js";

const index = z.number().int().min(0);
const coordinate = z.number().int().min(-1_000_000).max(1_000_000);
const sprite = { spriteId: idSchema };
const reference = { ...sprite, referenceId: idSchema };
const referenceFields = refImageSchema.shape;
const layer = { ...sprite, layerId: idSchema };
const target = z.strictObject({ ...layer, frameIndex: index });
const cel = { target };
const frame = { ...sprite, frameIndex: index };
const name = layerSchema.shape.name;
const durationMs = z.number().int().min(1);
const buffer = z
  .strictObject({
    colorMode: colorModeSchema,
    width: dimensionSchema,
    height: dimensionSchema,
    encoding: z.literal("base64"),
    data: z.string().max(Math.ceil(MAX_BUFFER_BYTES / 3) * 4),
  })
  .superRefine((value, context) => {
    try {
      decodeBase64(value.data, value.width * value.height * (value.colorMode === "rgba" ? 4 : 1));
    } catch {
      context.addIssue({
        code: "custom",
        path: ["data"],
        message: "Invalid canonical buffer bytes",
      });
    }
  });

export const structureParamSchemas = {
  SetArtBrief: z.strictObject({
    brief: artBriefSchema.nullable(),
    expectedBrief: artBriefSchema.nullable().optional(),
  }),
  SetStyleBible: z.strictObject({
    bible: styleBibleSchema,
    spriteIds: z.array(idSchema).min(1).max(4096).optional(),
  }),
  AddCanvasPin: z.strictObject({ ...sprite, guideId: idSchema, pin: canvasPinSchema }),
  ResolveCanvasPin: z.strictObject({
    ...sprite,
    pinId: idSchema,
    note: canvasPinSchema.shape.note,
  }),
  ClearCanvasPins: z.strictObject(sprite),
  SetSpriteProperties: z.strictObject({
    ...sprite,
    name: spriteBaseSchema.shape.name.optional(),
    gridSettings: spriteBaseSchema.shape.gridSettings.optional(),
    pixelAspect: spriteBaseSchema.shape.pixelAspect.optional(),
  }),
  AddSprite: z.strictObject({ sprite: projectSnapshotSchema.shape.sprites.element }),
  AddLayer: z.strictObject({ ...sprite, layer: layerSchema, index: index.optional() }),
  RemoveLayer: z.strictObject(layer),
  DuplicateLayer: z.strictObject({
    ...layer,
    ids: z.array(z.strictObject({ sourceId: idSchema, id: idSchema })).max(4096),
    name: name.optional(),
  }),
  RenameLayer: z.strictObject({ ...layer, name }),
  ReorderLayer: z.strictObject({ ...layer, index, parentId: idSchema.nullable().optional() }),
  SetLayerProperties: z.strictObject({
    ...layer,
    visible: z.boolean().optional(),
    locked: z.boolean().optional(),
    opacity: z.number().int().min(0).max(255).optional(),
    blendMode: blendModeSchema.optional(),
    isGuide: z.boolean().optional(),
  }),
  AddFrame: z.strictObject({
    ...sprite,
    index: index.optional(),
    durationMs: durationMs.optional(),
  }),
  RemoveFrame: z.strictObject(frame),
  DuplicateFrame: z.strictObject({ ...frame, index: index.optional() }),
  MoveFrame: z.strictObject({ ...sprite, from: index, to: index }),
  SetFrameDuration: z.union([
    z.strictObject({ ...frame, durationMs }),
    z.strictObject({ ...sprite, all: z.literal(true), durationMs }),
  ]),
  CreateTag: z.strictObject({ ...sprite, tag: tagSchema }),
  EditTag: z.strictObject({ ...sprite, name, tag: tagSchema }),
  DeleteTag: z.strictObject({ ...sprite, name }),
  SetCel: z.strictObject({ ...cel, buffer, x: coordinate.optional(), y: coordinate.optional() }),
  DeleteCel: z.strictObject(cel),
  LinkCel: z.strictObject({
    ...cel,
    source: z.strictObject({ layerId: idSchema, frameIndex: index }),
    x: coordinate.optional(),
    y: coordinate.optional(),
  }),
  UnlinkCel: z.strictObject(cel),
  MoveCel: z.strictObject({ ...cel, x: coordinate, y: coordinate }),
  MergeDown: z.strictObject(layer),
  Flatten: z.strictObject({ ...layer, name: name.optional() }),
  TrimSprite: z.strictObject(sprite),
  ResizeCanvas: z.strictObject({
    ...sprite,
    width: dimensionSchema,
    height: dimensionSchema,
    anchor: z.enum([
      "top-left",
      "top",
      "top-right",
      "left",
      "center",
      "right",
      "bottom-left",
      "bottom",
      "bottom-right",
    ]),
  }),
  ScaleSprite: z.strictObject({ ...sprite, factor: z.number().int().min(1).max(2048) }),
  AddReference: z.strictObject({
    ...sprite,
    reference: refImageSchema,
    asset: serializedReferenceAssetSchema.optional(),
  }),
  RemoveReference: z.strictObject(reference),
  SetReferenceTransform: z.strictObject({
    ...reference,
    x: referenceFields.x.optional(),
    y: referenceFields.y.optional(),
    scale: referenceFields.scale.optional(),
    rotation: referenceFields.rotation.optional(),
    flipH: referenceFields.flipH.optional(),
    flipV: referenceFields.flipV.optional(),
    placement: referenceFields.placement.optional(),
    tintMode: referenceFields.tintMode,
  }),
  SetReferenceOpacity: z.strictObject({ ...reference, opacity: referenceFields.opacity }),
  SetReferenceVisibility: z.strictObject({ ...reference, visible: referenceFields.visible }),
  LockReference: z.strictObject({ ...reference, locked: referenceFields.locked }),
  ReorderReferences: z.strictObject({ ...reference, index }),
  ReplaceReferenceAsset: z.strictObject({
    ...reference,
    sourceInfo: referenceFields.sourceInfo,
    asset: serializedReferenceAssetSchema.optional(),
  }),
};

export type StructureCommandData = {
  [K in keyof typeof structureParamSchemas]: {
    type: K;
    params: z.infer<(typeof structureParamSchemas)[K]>;
  };
}[keyof typeof structureParamSchemas];

const envelope = z.strictObject({ type: z.string(), params: z.unknown() });

export function parseStructureCommand(input: unknown): StructureCommandData {
  const value = envelope.parse(input);
  if (!Object.hasOwn(structureParamSchemas, value.type))
    throw new TypeError("Unknown structure command");
  const type = value.type as keyof typeof structureParamSchemas;
  return { type, params: structureParamSchemas[type].parse(value.params) } as StructureCommandData;
}
