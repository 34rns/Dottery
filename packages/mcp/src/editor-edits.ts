import {
  type Cel,
  layerSchema,
  type Palette,
  type Project,
  type Sprite,
  tileRefSchema,
} from "@dottery/core";
import { hexToRgba } from "@dottery/core/color";
import { type CelTarget, serializeBuffer } from "@dottery/core/commands";
import {
  buildCelTransform,
  buildEditorCut,
  buildEditorPaste,
  buildEditorPasteDestination,
  captureEditorClipboard,
  type EditorClipboard,
} from "@dottery/core/helpers";
import {
  colorRangeSelection,
  combineSelections,
  createSelection,
  deserializeSelection,
  ellipseSelection,
  invertSelection,
  moveSelection,
  polygonSelection,
  projectSelection,
  rectangleSelection,
  type SelectionMask,
  selectionBounds,
  serializeSelection,
  wandSelection,
} from "@dottery/core/selection";
import { transformOperationSchema } from "@dottery/core/transform";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { type DaemonClient, MAX_COMMAND_BYTES } from "./daemon-client.js";
import type { Edit, RegisterTool, View } from "./tools.js";

type Context = {
  register: RegisterTool;
  view(projectId: string): Promise<View>;
  edit(
    projectId: string,
    label: string,
    build: (project: Project, current: View) => Edit | Promise<Edit>,
  ): Promise<CallToolResult>;
  result(data: Record<string, unknown>, extra?: CallToolResult["content"]): CallToolResult;
  client: DaemonClient;
};

const id = z
  .string()
  .min(1)
  .max(128)
  .refine((value) => value.trim().length > 0);
const spriteFields = { project_id: id, sprite_id: id };
const layerFields = { ...spriteFields, layer: id };
const index = z.number().int().nonnegative();
const targetFields = { ...layerFields, frame: index };
const coordinate = z.number().int().min(-1_000_000).max(1_000_000);
const point = z.strictObject({ x: coordinate, y: coordinate });
const extent = z.number().int().min(1).max(2048);
const region = point.extend({ width: extent, height: extent });
const marquee = point.extend({
  width: z.number().int().min(1).max(8192),
  height: z.number().int().min(1).max(8192),
});
const selection = z.strictObject({
  width: extent,
  height: extent,
  encoding: z.literal("base64"),
  data: z.string().max(699_052),
});
const selectionFields = {
  scope: z.enum(["layer", "selection"]).optional(),
  region: region.optional(),
  selection: selection.optional(),
};
const combine = z.enum(["add", "subtract", "intersect"]).optional();
const byte = z.number().int().min(0).max(255);
const tolerance = byte.optional();
const color = z.union([
  byte,
  z.string().regex(/^#?(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i),
]);
const selectionOperation = z.discriminatedUnion("type", [
  z.strictObject({ type: z.enum(["rectangle", "ellipse"]), region: marquee, combine }),
  z.strictObject({ type: z.literal("polygon"), points: z.array(point).min(3).max(4096), combine }),
  z.strictObject({
    type: z.literal("wand"),
    seed: point,
    tolerance,
    contiguous: z.boolean().optional(),
    combine,
  }),
  z.strictObject({ type: z.literal("color_range"), color, tolerance, combine }),
  z.strictObject({ type: z.enum(["all", "clear", "invert"]) }),
  z.strictObject({
    type: z.literal("translate"),
    dx: coordinate,
    dy: coordinate,
    wrapX: z.boolean().optional(),
    wrapY: z.boolean().optional(),
  }),
]);
const buffer = z.strictObject({
  colorMode: z.enum(["rgba", "indexed"]),
  width: extent,
  height: extent,
  encoding: z.literal("base64"),
  data: z.string().max(MAX_COMMAND_BYTES),
});
const tileIndex = index.max(4095);
const editorReply = z.object({ type: z.literal("editor-control"), projectId: id, sequence: index });

type TargetArgs = z.infer<z.ZodObject<typeof targetFields>>;
type SelectionFields = z.infer<z.ZodObject<typeof selectionFields>>;
type SelectionOperation = z.infer<typeof selectionOperation>;
type Addressed = { target: CelTarget; sprite: Sprite; cel: Cel; palette: Palette };
type SelectionAddress = { targetKey: string; geometryKey: string };
type SelectionState = SelectionAddress & {
  mask: SelectionMask;
  revision: number;
  stagedSprites?: WeakRef<Project["sprites"]>;
};
type EditorState = { selection: SelectionState | null; clipboard: EditorClipboard | null };
type SelectionTarget = {
  target: CelTarget;
  sprite: Pick<Sprite, "width" | "height">;
  cel: Pick<Cel, "x" | "y"> & { buffer: Pick<Cel["buffer"], "width" | "height"> };
};
type SelectionUpdate = { current: View; addressed: SelectionTarget; mask: SelectionMask };

function spriteIn(project: Project, spriteId: string): Sprite {
  const sprite = project.sprites.find((entry) => entry.id === spriteId);
  if (!sprite) throw new Error("Sprite does not exist; inspect get_sprite_info");
  return sprite;
}

function address(project: Project, args: TargetArgs): Addressed {
  const sprite = spriteIn(project, args.sprite_id);
  const layer = sprite.layers.find((entry) => entry.id === args.layer);
  if (layer?.type !== "image") throw new Error("Target must reference an existing image layer");
  if (!sprite.frames[args.frame]) throw new Error("Target frame does not exist");
  const cel = sprite.cels.find(
    (entry) => entry.layerId === layer.id && entry.frameIndex === args.frame,
  );
  if (!cel) throw new Error("Target image cel does not exist");
  const palette = project.palettes.find((entry) => entry.id === sprite.paletteId);
  if (!palette) throw new Error("Sprite palette does not exist");
  return {
    sprite,
    cel,
    palette,
    target: { spriteId: sprite.id, layerId: layer.id, frameIndex: args.frame },
  };
}

function selectionAddress(
  projectId: string,
  { target, sprite, cel }: SelectionTarget,
): SelectionAddress {
  return {
    targetKey: JSON.stringify([projectId, target.spriteId, target.layerId, target.frameIndex]),
    geometryKey: JSON.stringify([
      cel.buffer.width,
      cel.buffer.height,
      cel.x,
      cel.y,
      sprite.width,
      sprite.height,
    ]),
  };
}

function rememberSelection(
  current: View,
  addressed: SelectionTarget,
  mask: SelectionMask,
  revision = current.revision,
): SelectionState {
  return {
    ...selectionAddress(current.project.id, addressed),
    mask,
    revision,
    // Structural History replaces the sprites array; pixel edits keep its identity.
    ...(current.pending ? { stagedSprites: new WeakRef(current.project.sprites) } : {}),
  };
}

function storedSelection(
  state: EditorState,
  current: View,
  addressed: SelectionTarget,
  checkStale: boolean,
) {
  const address = selectionAddress(current.project.id, addressed);
  const selection = state.selection;
  if (selection?.targetKey !== address.targetKey) return;
  if (
    selection.geometryKey === address.geometryKey &&
    selection.revision === current.revision &&
    (!current.pending || selection.stagedSprites?.deref() === current.project.sprites)
  )
    return selection.mask;
  if (checkStale)
    throw new Error(
      "Selection is stale; select pixels again in the current document or supply an explicit region or mask",
    );
}

function selectionFor(
  addressed: Addressed,
  state: EditorState,
  current: View,
  input: TargetArgs & SelectionFields,
) {
  const { width, height } = addressed.cel.buffer;
  if (input.region && input.selection) throw new Error("Supply either region or selection");
  if (input.scope === "layer") {
    if (input.region || input.selection)
      throw new Error("Layer scope does not take a region or selection");
    return;
  }
  if (input.region) return rectangleSelection(width, height, input.region);
  if (input.selection) {
    const mask = deserializeSelection(input.selection);
    if (mask.width !== width || mask.height !== height)
      throw new Error("Selection dimensions must match the raw cel");
    return mask;
  }
  const retained = storedSelection(state, current, addressed, true);
  if (input.scope === "selection" && !retained)
    throw new Error("Select pixels or provide a region or an explicit selection mask first");
  return retained;
}

function colorFor({ cel, palette }: Addressed, color: string | number) {
  if (typeof color === "number") {
    const entry = palette.colors[color];
    if (!entry) throw new Error("Palette index does not exist; inspect get_palette");
    const { r, g, b, a } = entry;
    return cel.buffer.colorMode === "indexed" ? color : { r, g, b, a };
  }
  const rgba = hexToRgba(color);
  if (cel.buffer.colorMode === "rgba") return rgba;
  if (rgba.a === 0) return 0;
  const found = palette.colors.findIndex(
    ({ r, g, b, a }) => r === rgba.r && g === rgba.g && b === rgba.b && a === rgba.a,
  );
  if (found < 0)
    throw new Error("Color does not exist in the indexed palette; use an existing index");
  return found;
}

function nextSelection(
  addressed: Addressed,
  action: SelectionOperation,
  previous?: SelectionMask,
): SelectionMask | null {
  const { width, height } = addressed.cel.buffer;
  switch (action.type) {
    case "all":
      return createSelection(width, height, true);
    case "clear":
      return null;
    case "invert":
      return invertSelection(previous ?? createSelection(width, height, true));
    case "translate":
      if (!previous) throw new Error("Select pixels in this cel before translating the marquee");
      return moveSelection(previous, action.dx, action.dy, action.wrapX, action.wrapY);
  }
  let picked: SelectionMask;
  switch (action.type) {
    case "rectangle":
      picked = rectangleSelection(width, height, action.region);
      break;
    case "ellipse":
      picked = ellipseSelection(width, height, action.region);
      break;
    case "polygon":
      picked = polygonSelection(width, height, action.points);
      break;
    case "wand":
      picked = wandSelection(addressed.cel.buffer, action.seed, {
        contiguous: action.contiguous,
        tolerance: action.tolerance,
      });
      break;
    case "color_range":
      picked = colorRangeSelection(
        addressed.cel.buffer,
        colorFor(addressed, action.color),
        action.tolerance,
      );
      break;
  }
  return action.combine
    ? combineSelections(
        previous ?? createSelection(width, height, action.combine !== "add"),
        picked,
        action.combine,
      )
    : picked;
}

const geometry = (mask: SelectionMask | null) =>
  mask ? { width: mask.width, height: mask.height, bounds: selectionBounds(mask) ?? null } : null;

const clipboardInfo = (clip: EditorClipboard) => ({
  color_mode: clip.buffer.colorMode,
  bounds: clip.bounds,
});

export function registerEditorEdits({ register, view, edit, result, client }: Context): void {
  const confirmed: EditorState = { selection: null, clipboard: null };
  // A detached project has a new identity per batch; its state is never promoted implicitly.
  const detached = new WeakMap<Project, EditorState>();
  function stateFor({ project, pending }: View): EditorState {
    if (!pending) return confirmed;
    const state = detached.get(project);
    if (state) return state;
    // Keep any confirmed mask only to flag accidental reuse. It cannot bind to a detached cel.
    const copy = { ...confirmed };
    detached.set(project, copy);
    return copy;
  }

  async function publish(
    projectId: string,
    addressed: SelectionTarget,
    mask: SelectionMask | null,
    expectedRevision: number,
  ) {
    const { sprite, cel, target } = addressed;
    const spriteMask = mask ? projectSelection(mask, sprite.width, sprite.height, cel) : null;
    const reply = editorReply.parse(
      await client.json(`/api/projects/${encodeURIComponent(projectId)}/editor`, {
        expectedRevision,
        action: {
          type: "selection",
          target,
          mask: spriteMask ? serializeSelection(spriteMask) : null,
        },
      }),
    );
    if (reply.projectId !== projectId)
      throw new Error("Daemon acknowledged a different editor project");
    return reply.sequence;
  }

  async function updateAfterEdit(
    projectId: string,
    response: CallToolResult,
    update?: SelectionUpdate,
  ) {
    if (!update || response.isError) return response;
    const { current, addressed, mask } = update;
    const details = response.structuredContent;
    const out = { ...details, selection: geometry(mask) };
    const revision = details?.revision;
    if (typeof revision !== "number") return result({ ...out, selection_published: false });
    stateFor(current).selection = rememberSelection(current, addressed, mask, revision);
    if (current.pending) return result(out);
    try {
      return result({
        ...out,
        editor_sequence: await publish(projectId, addressed, mask, revision),
      });
    } catch {
      // The edit already committed. A separate view message must never make it look safe to replay.
      return result({ ...out, selection_published: false });
    }
  }

  register(
    "select",
    "Set or modify one explicit raw cel's transient selection: rectangle, ellipse, polygon, wand, color range, all, clear, invert, or translate. No artwork or Undo changes.",
    { ...targetFields, operation: selectionOperation },
    async (args) => {
      const current = await view(args.project_id);
      const { project, revision, pending } = current;
      const addressed = address(project, args);
      const state = stateFor(current);
      const operation = args.operation;
      const usesSelection =
        operation.type === "translate" ||
        operation.type === "invert" ||
        ("combine" in operation && operation.combine !== undefined);
      const mask = nextSelection(
        addressed,
        operation,
        storedSelection(state, current, addressed, usesSelection),
      );
      const sequence = pending
        ? undefined
        : await publish(args.project_id, addressed, mask, revision);
      if (mask) state.selection = rememberSelection(current, addressed, mask);
      else if (state.selection?.targetKey === selectionAddress(project.id, addressed).targetKey)
        state.selection = null;
      return result({
        project_id: args.project_id,
        revision,
        changed: false,
        pending,
        selection: geometry(mask),
        ...(sequence === undefined ? {} : { editor_sequence: sequence }),
      });
    },
  );

  register(
    "transform",
    "Transform raw cel pixels with flip, clockwise quarter turn, Rotsprite, integer scale, or shift/wrap. An explicit region or packed cel-local selection overrides the active selection; scope layer ignores it.",
    { ...targetFields, ...selectionFields, operation: transformOperationSchema },
    async (args) => {
      let update: SelectionUpdate | undefined;
      const response = await edit(args.project_id, "Transform", (project, current) => {
        const addressed = address(project, args);
        const mask = selectionFor(addressed, stateFor(current), current, args);
        const transformed = buildCelTransform(project, addressed.target, args.operation, mask);
        if (transformed.selection) update = { current, addressed, mask: transformed.selection };
        return { command: transformed.command };
      });
      return updateAfterEdit(args.project_id, response, update);
    },
  );

  register(
    "clipboard_copy",
    "Copy raw cel data and selection membership to this MCP session's internal clipboard. Returns compact source geometry.",
    { ...targetFields, ...selectionFields },
    async (args) => {
      const current = await view(args.project_id);
      const { project, revision, pending } = current;
      const addressed = address(project, args);
      const state = stateFor(current);
      const mask = selectionFor(addressed, state, current, args);
      const clip = captureEditorClipboard(addressed.cel.buffer, addressed.palette, mask);
      state.clipboard = clip;
      return result({
        project_id: args.project_id,
        revision,
        changed: false,
        pending,
        clipboard: clipboardInfo(clip),
      });
    },
  );

  register(
    "clipboard_cut",
    "Copy the addressed cel region or selection to the internal clipboard and clear only those pixels in a shared Undo step.",
    { ...targetFields, ...selectionFields },
    async (args) => {
      let captured: { current: View; clip: EditorClipboard } | undefined;
      const response = await edit(args.project_id, "Cut", (project, current) => {
        const addressed = address(project, args);
        const mask = selectionFor(addressed, stateFor(current), current, args);
        const clip = captureEditorClipboard(addressed.cel.buffer, addressed.palette, mask);
        captured = { current, clip };
        return {
          command: buildEditorCut(project, addressed.target, clip),
          details: { clipboard: clipboardInfo(clip) },
        };
      });
      if (captured && !response.isError) stateFor(captured.current).clipboard = captured.clip;
      return response;
    },
  );

  register(
    "clipboard_paste",
    "Paste exact internal clipboard members into the addressed cel (requires x and y), a new layer (sprite coordinates, default 0,0), or a new sprite sized to the crop (origin 0,0). New destinations return their sprite, layer and frame IDs.",
    {
      ...targetFields,
      x: coordinate.optional(),
      y: coordinate.optional(),
      destination: z.enum(["cel", "layer", "sprite"]).default("cel"),
      name: layerSchema.shape.name.optional(),
    },
    async (args) => {
      const { destination, name } = args;
      if (
        (args.x === undefined) !== (args.y === undefined) ||
        (destination === "cel" && args.x === undefined)
      )
        throw new Error("Supply both x and y for the paste position");
      if (destination === "cel" && name !== undefined)
        throw new Error("A name is only valid for a new layer or sprite");
      const position = { x: args.x ?? 0, y: args.y ?? 0 };
      if (destination === "sprite" && (position.x !== 0 || position.y !== 0))
        throw new Error("A clipboard-sized sprite starts at x: 0, y: 0");
      let update: SelectionUpdate | undefined;
      const label = destination === "cel" ? "Paste" : `Paste as new ${destination}`;
      const response = await edit(args.project_id, label, (project, current) => {
        const clip = stateFor(current).clipboard;
        if (!clip)
          throw new Error(
            "Internal clipboard is empty; call clipboard_copy or clipboard_cut first",
          );
        let addressed: SelectionTarget;
        let paste: Edit;
        if (destination === "cel") {
          addressed = address(project, args);
          const { command, summary } = buildEditorPaste(project, addressed.target, clip, position);
          paste = { command, details: { summary } };
        } else {
          const anchor = { spriteId: args.sprite_id, layerId: args.layer, frameIndex: args.frame };
          const { command, target, size } = buildEditorPasteDestination(
            project,
            anchor,
            clip,
            destination,
            position,
            name,
          );
          addressed = { target, sprite: size, cel: { x: 0, y: 0, buffer: size } };
          paste = {
            command,
            details: {
              sprite_id: target.spriteId,
              layer: target.layerId,
              frame: target.frameIndex,
              destination,
            },
          };
        }
        const { width, height } = addressed.cel.buffer;
        const mask = projectSelection(clip.membership, width, height, position);
        update = { current, addressed, mask };
        return paste;
      });
      return updateAfterEdit(args.project_id, response, update);
    },
  );

  register(
    "get_tilemaps",
    "List static tilemap metadata. With an explicit tilemap layer, read a region of at most 4096 row-major grid cells and/or one exact tile bitmap.",
    {
      ...spriteFields,
      layer: id.optional(),
      region: region.optional(),
      tile_index: tileIndex.optional(),
    },
    async (args) => {
      const { project, revision, pending } = await view(args.project_id);
      const sprite = spriteIn(project, args.sprite_id);
      if (!args.layer && (args.region || args.tile_index !== undefined))
        throw new Error("An explicit tilemap layer is required for region or tile reads");
      if (args.layer && sprite.layers.find((layer) => layer.id === args.layer)?.type !== "tilemap")
        throw new Error("Target must reference an existing tilemap layer");
      const maps = (sprite.tilemaps ?? []).filter(
        (map) => !args.layer || map.layerId === args.layer,
      );
      if (args.layer && !maps.length) throw new Error("Tilemap payload does not exist");
      const tilemaps = maps.map((map) => {
        const area = args.region;
        const cells = [];
        if (area) {
          if (
            area.x < 0 ||
            area.y < 0 ||
            area.x + area.width > map.columns ||
            area.y + area.height > map.rows
          )
            throw new Error("Tilemap region is outside the grid");
          if (area.width * area.height > 4096)
            throw new Error("Read at most 4096 tile cells per region");
          for (let y = area.y; y < area.y + area.height; y++)
            cells.push(
              ...map.cells.slice(y * map.columns + area.x, y * map.columns + area.x + area.width),
            );
        }
        const tile = args.tile_index === undefined ? undefined : map.tiles[args.tile_index];
        if (args.tile_index !== undefined && !tile) throw new Error("Tile does not exist");
        if (tile && tile.data.byteLength > 256 * 1024)
          throw new Error("Tile read exceeds 256 KiB of bitmap bytes");
        return {
          layer: map.layerId,
          tile_width: map.tileWidth,
          tile_height: map.tileHeight,
          columns: map.columns,
          rows: map.rows,
          tile_count: map.tiles.length,
          color_mode: map.tiles[0]?.colorMode ?? null,
          ...(area ? { region: area, cells } : {}),
          ...(tile ? { tile: { index: args.tile_index, buffer: serializeBuffer(tile) } } : {}),
        };
      });
      return result({ project_id: args.project_id, revision, pending, changed: false, tilemaps });
    },
    true,
  );

  register(
    "set_tile",
    "Replace one existing static tile bitmap: exact mode, dimensions, and canonical base64 bytes.",
    { ...layerFields, tile_index: tileIndex, buffer },
    async (args) =>
      edit(args.project_id, "Set tile", () => ({
        command: {
          type: "SetTile",
          params: {
            spriteId: args.sprite_id,
            layerId: args.layer,
            tileIndex: args.tile_index,
            buffer: args.buffer,
          },
        },
      })),
  );

  register(
    "stamp_tiles",
    "Set or clear static tilemap cells by integer grid coordinates, with exact tile reference transforms. All cells share one Undo step.",
    {
      ...layerFields,
      cells: z
        .array(point.extend({ ref: tileRefSchema.nullable() }))
        .min(1)
        .max(65_536),
    },
    async (args) =>
      edit(args.project_id, "Stamp tiles", () => ({
        command: {
          type: "StampTiles",
          params: { spriteId: args.sprite_id, layerId: args.layer, cells: args.cells },
        },
      })),
  );
}
