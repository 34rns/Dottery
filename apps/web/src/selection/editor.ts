import {
  cloneBuffer,
  cloneProject,
  createCel,
  createIndexedBuffer,
  createLayer,
  createRgbaBuffer,
  createSprite,
  type IndexedBuffer,
  type Palette,
  type PixelBuffer,
  type Project,
  type RGBA,
  serializeProject,
} from "@dottery/core";
import { colorDistance } from "@dottery/core/color";
import {
  type CelTarget,
  type CommandData,
  createCommand,
  serializeBuffer,
} from "@dottery/core/commands";
import { type RasterImage, renderFrames } from "@dottery/core/formats";
import { copyRegion, getPixel, type PixelColor, type Rect } from "@dottery/core/raster";
import {
  cloneSelection,
  createSelection,
  type SelectionMask,
  selectionBounds,
  selectionContains,
  serializeSelection,
} from "@dottery/core/selection";
import {
  type TransformOperation,
  transformSelectedBuffer,
  validateTransformOperation,
} from "@dottery/core/transform";
import type { SelectionEditor, SelectionEditorOptions } from "./types.js";

const ZERO: RGBA = { r: 0, g: 0, b: 0, a: 0 };
type SetPixels = Extract<CommandData, { type: "SetPixels" }>;
type Clipboard = {
  content: PixelBuffer;
  membership: IndexedBuffer;
  palette: Palette;
  x: number;
  y: number;
};
type Pending = {
  base: Project;
  snapshot: string;
  target: CelTarget;
  before: SelectionMask | null;
  after: SelectionMask | null;
  command: CommandData;
  image: RasterImage;
  kind: "move" | "paste" | "transform";
  clipboard?: Clipboard;
  operation?: TransformOperation;
  dx: number;
  dy: number;
};

function addressed(project: Project, target: CelTarget) {
  const sprite = project.sprites.find((entry) => entry.id === target.spriteId);
  const layer = sprite?.layers.find((entry) => entry.id === target.layerId);
  if (!sprite || layer?.type !== "image" || !sprite.frames[target.frameIndex])
    throw new Error("Select an existing image layer and frame");
  const cel = sprite.cels.find(
    (entry) => entry.layerId === target.layerId && entry.frameIndex === target.frameIndex,
  );
  const palette = project.palettes.find((entry) => entry.id === sprite.paletteId);
  if (!palette) throw new Error("Sprite palette does not exist");
  return { sprite, cel, palette };
}

const sameTarget = (a: CelTarget, b: CelTarget) =>
  a.spriteId === b.spriteId && a.layerId === b.layerId && a.frameIndex === b.frameIndex;
const ownedMask = (mask: SelectionMask | null) => (mask ? cloneSelection(mask) : null);
const batch = (commands: CommandData[]): CommandData =>
  commands.length === 1 ? (commands[0] as CommandData) : { type: "Batch", params: { commands } };
const channels = ({ r, g, b, a }: RGBA): RGBA => ({ r, g, b, a });
const paletteKey = (palette: Palette) => JSON.stringify(palette.colors.map(channels));

function rgbaImage(clipboard: Clipboard): RasterImage {
  const { content, palette } = clipboard;
  const data = new Uint8ClampedArray(content.width * content.height * 4);
  if (content.colorMode === "rgba") data.set(content.data);
  else
    for (let i = 0; i < content.data.length; i++) {
      const index = content.data[i] as number;
      const color = index === 0 ? ZERO : (palette.colors[index] as RGBA);
      data.set([color.r, color.g, color.b, color.a], i * 4);
    }
  return { width: content.width, height: content.height, data };
}

function convert(clipboard: Clipboard, mode: "rgba" | "indexed", palette: Palette): PixelBuffer {
  if (
    clipboard.content.colorMode === mode &&
    (mode === "rgba" || paletteKey(clipboard.palette) === paletteKey(palette))
  )
    return cloneBuffer(clipboard.content);
  const image = rgbaImage(clipboard);
  if (mode === "rgba") return createRgbaBuffer(image.width, image.height, image.data);
  const output = createIndexedBuffer(image.width, image.height);
  const cache = new Map<string, number>();
  for (let i = 0; i < output.data.length; i++) {
    const offset = i * 4;
    const color = {
      r: image.data[offset] as number,
      g: image.data[offset + 1] as number,
      b: image.data[offset + 2] as number,
      a: image.data[offset + 3] as number,
    };
    if (color.a === 0) continue;
    const key = `${color.r},${color.g},${color.b},${color.a}`;
    let index = cache.get(key);
    if (index === undefined) {
      if ((cache.size + 1) * palette.colors.length > 16_777_216)
        throw new RangeError("Clipboard palette matching exceeds 16777216 comparisons");
      let nearest = Infinity;
      for (let candidate = 1; candidate < palette.colors.length; candidate++) {
        const entry = palette.colors[candidate] as RGBA;
        if (!entry.a) continue;
        const distance = colorDistance(color, channels(entry));
        if (distance < nearest) {
          nearest = distance;
          index = candidate;
        }
      }
      if (index === undefined)
        throw new Error("Visible clipboard pixels need a visible palette entry");
      cache.set(key, index);
    }
    output.data[i] = index;
  }
  return output;
}

function capture(
  project: Project,
  target: CelTarget,
  selection: SelectionMask | null,
): Clipboard | null {
  const { sprite, cel, palette } = addressed(project, target);
  if (!cel) throw new Error("Selection editing requires an existing image cel");
  const mask = selection ?? createSelection(sprite.width, sprite.height, true);
  const bounds = selectionBounds(mask);
  if (!bounds) return null;
  const content = copyRegion(cel.buffer, { ...bounds, x: bounds.x - cel.x, y: bounds.y - cel.y });
  if (!content) return null;
  const membership = createIndexedBuffer(bounds.width, bounds.height);
  const stride = content.colorMode === "rgba" ? 4 : 1;
  for (let y = 0; y < bounds.height; y++)
    for (let x = 0; x < bounds.width; x++) {
      const index = y * bounds.width + x;
      if (selectionContains(mask, bounds.x + x, bounds.y + y)) membership.data[index] = 1;
      else content.data.fill(0, index * stride, (index + 1) * stride);
    }
  return {
    content,
    membership,
    palette: { ...palette, colors: palette.colors.map(channels) },
    x: bounds.x,
    y: bounds.y,
  };
}

function member(mask: SelectionMask, x: number, y: number) {
  if (x < 0 || y < 0 || x >= mask.width || y >= mask.height) return;
  const index = y * mask.width + x;
  mask.data[index >> 3] = (mask.data[index >> 3] as number) | (1 << (index & 7));
}

function transformedSelection(
  project: Project,
  target: CelTarget,
  selection: SelectionMask,
  operation: TransformOperation,
): SelectionMask {
  const { sprite, cel } = addressed(project, target);
  if (!cel) throw new Error("Selection editing requires an existing image cel");
  const source = capture(project, target, selection);
  const output = createSelection(sprite.width, sprite.height);
  if (!source) return output;
  const result =
    operation.type === "shift"
      ? source
      : transformSelectedBuffer(source.content, source.membership, operation);
  for (let y = 0; y < result.membership.height; y++)
    for (let x = 0; x < result.membership.width; x++) {
      if (!result.membership.data[y * result.membership.width + x]) continue;
      let dx = source.x - cel.x + x;
      let dy = source.y - cel.y + y;
      if (operation.type === "shift") {
        dx += operation.dx;
        dy += operation.dy;
        if (operation.wrapX) dx = ((dx % cel.buffer.width) + cel.buffer.width) % cel.buffer.width;
        if (operation.wrapY)
          dy = ((dy % cel.buffer.height) + cel.buffer.height) % cel.buffer.height;
      }
      if (dx >= 0 && dy >= 0 && dx < cel.buffer.width && dy < cel.buffer.height)
        member(output, cel.x + dx, cel.y + dy);
    }
  return output;
}

/** Transient state owns every mask/clipboard byte; only commit() reaches the live command path. */
export function createSelectionEditor(options: SelectionEditorOptions): SelectionEditor {
  let selection: SelectionMask | null = null;
  let selectionSprite = "";
  let clipboard: Clipboard | null = null;
  let pending: Pending | null = null;
  const fail = (error: unknown) =>
    options.error(error instanceof Error ? error.message : "Selection edit failed");
  const attempt = <T>(action: () => T, fallback: T): T => {
    try {
      return action();
    } catch (error) {
      fail(error);
      return fallback;
    }
  };
  const currentSelection = () => {
    if (!selection) return null;
    const sprite = options.project.sprites.find((s) => s.id === options.getTarget().spriteId);
    if (
      selection &&
      (sprite?.id !== selectionSprite ||
        sprite.width !== selection.width ||
        sprite.height !== selection.height)
    )
      selection = null;
    return selection;
  };
  const setSelection = (value: SelectionMask | null) => {
    if (
      selection &&
      value &&
      selectionSprite === options.getTarget().spriteId &&
      selection.width === value.width &&
      selection.height === value.height &&
      selection.data.every((byte, index) => byte === value.data[index])
    )
      return;
    selection = ownedMask(value);
    selectionSprite = options.getTarget().spriteId;
  };
  const cancel = () => {
    if (!pending) return;
    const before = pending.before;
    const spriteId = pending.target.spriteId;
    pending = null;
    setSelection(before);
    selectionSprite = spriteId;
    currentSelection();
    options.changed();
  };
  const fresh = () => {
    if (
      pending &&
      (!sameTarget(pending.target, options.getTarget()) ||
        pending.snapshot !== serializeProject(options.project))
    ) {
      cancel();
      throw new Error("The target or document changed; the pending selection edit was canceled");
    }
  };
  const prepare = (
    command: CommandData,
    after: SelectionMask | null,
    kind: Pending["kind"],
    source?: Pending,
  ): Pending => {
    const target = source?.target ?? { ...options.getTarget() };
    const base = source?.base ?? cloneProject(options.project);
    const preview = cloneProject(base);
    createCommand(command).apply(preview);
    const rendered = renderFrames(preview, target.spriteId, { frames: [target.frameIndex] })[0]
      ?.image;
    if (!rendered) throw new Error("Selection preview frame does not exist");
    const { sprite } = addressed(base, target);
    const padded = copyRegion(
      { ...rendered, colorMode: "rgba" },
      {
        x: 0,
        y: 0,
        width: sprite.width,
        height: sprite.height,
      },
    );
    if (padded?.colorMode !== "rgba") throw new Error("Selection preview canvas does not exist");
    const image: RasterImage = { width: padded.width, height: padded.height, data: padded.data };
    return {
      base,
      snapshot: source?.snapshot ?? serializeProject(options.project),
      target,
      before: source ? source.before : ownedMask(currentSelection()),
      after: ownedMask(after),
      command,
      image,
      kind,
      dx: source?.dx ?? 0,
      dy: source?.dy ?? 0,
    };
  };
  const show = (value: Pending) => {
    pending = value;
    setSelection(value.after);
    options.changed();
  };
  const execute = (command: CommandData, label: string) => {
    const check = createCommand(command).apply(cloneProject(options.project));
    if (check.changes.length) options.commit(command, label);
  };
  const commit = () =>
    attempt(() => {
      fresh();
      const active = pending;
      if (!active) return;
      try {
        execute(
          active.command,
          active.kind === "paste"
            ? "Paste"
            : active.kind === "move"
              ? "Move selection"
              : "Transform",
        );
      } catch (error) {
        cancel();
        throw error;
      }
      pending = null;
      setSelection(active.after);
      currentSelection();
      options.changed();
    }, undefined);
  const placed = (
    source: Pending,
    original: Clipboard,
    dx: number,
    dy: number,
    operation = source.operation,
  ): Pending => {
    const { sprite, cel } = addressed(source.base, source.target);
    if (!cel) throw new Error("Pasting requires an existing image cel");
    const clip =
      !operation || operation.type === "shift"
        ? original
        : {
            ...original,
            ...transformSelectedBuffer(original.content, original.membership, operation),
          };
    const commands: CommandData[] = [];
    let pixels: SetPixels["params"]["pixels"] = [];
    const mask = createSelection(sprite.width, sprite.height);
    const flush = () => {
      if (pixels.length)
        commands.push({ type: "SetPixels", params: { target: source.target, pixels } });
      pixels = [];
    };
    for (let y = 0; y < clip.content.height; y++)
      for (let x = 0; x < clip.content.width; x++) {
        if (!clip.membership.data[y * clip.content.width + x]) continue;
        let cx = clip.x + dx + x - cel.x;
        let cy = clip.y + dy + y - cel.y;
        if (operation?.type === "shift") {
          cx += operation.dx;
          cy += operation.dy;
          if (operation.wrapX) cx = ((cx % cel.buffer.width) + cel.buffer.width) % cel.buffer.width;
          if (operation.wrapY)
            cy = ((cy % cel.buffer.height) + cel.buffer.height) % cel.buffer.height;
        }
        const sx = cx + cel.x;
        const sy = cy + cel.y;
        if (
          sx < 0 ||
          sy < 0 ||
          sx >= sprite.width ||
          sy >= sprite.height ||
          cx < 0 ||
          cy < 0 ||
          cx >= cel.buffer.width ||
          cy >= cel.buffer.height
        )
          continue;
        member(mask, sx, sy);
        pixels.push({ x: cx, y: cy, color: getPixel(clip.content, x, y) as PixelColor });
        if (pixels.length === 65_536) flush();
      }
    flush();
    const value = prepare(batch(commands), mask, "paste", source);
    return { ...value, clipboard: source.clipboard, dx, dy, ...(operation ? { operation } : {}) };
  };
  const transform = (input: TransformOperation) => {
    fresh();
    const operation = validateTransformOperation(input);
    if (pending?.kind === "paste" && pending.clipboard) {
      const active = pending;
      const clip = active.clipboard as Clipboard;
      show(placed(active, clip, active.dx, active.dy, operation));
      return;
    }
    const source = pending?.kind === "transform" ? pending : undefined;
    if (pending && !source) cancel();
    const target = source?.target ?? { ...options.getTarget() };
    const base = source?.base ?? options.project;
    const selected = source ? source.before : currentSelection();
    const after = selected ? transformedSelection(base, target, selected, operation) : null;
    const command: CommandData =
      operation.type === "scale" && !selected
        ? { type: "ScaleSprite", params: { spriteId: target.spriteId, factor: operation.factor } }
        : {
            type: "Transform",
            params: {
              target,
              operation,
              ...(selected ? { scope: "selection", selection: serializeSelection(selected) } : {}),
            },
          };
    show(prepare(command, after, "transform", source));
  };
  const copy = (): RasterImage | null =>
    attempt(() => {
      fresh();
      const source = pending ? cloneProject(pending.base) : options.project;
      if (pending) createCommand(pending.command).apply(source);
      const captured = capture(source, options.getTarget(), currentSelection());
      if (!captured) return null;
      clipboard = captured;
      options.changed();
      return rgbaImage(captured);
    }, null);

  return {
    get selection() {
      return currentSelection();
    },
    get preview() {
      return pending?.image ?? null;
    },
    get floating() {
      return pending !== null && pending.kind !== "transform";
    },
    get hasClipboard() {
      return clipboard !== null;
    },
    select(value, notify = true) {
      if (value === null) {
        pending = null;
        selection = null;
        selectionSprite = "";
        if (notify) options.changed();
        return;
      }
      attempt(() => {
        const { sprite } = addressed(options.project, options.getTarget());
        const owned = ownedMask(value);
        if (owned && (owned.width !== sprite.width || owned.height !== sprite.height))
          throw new RangeError("Selection dimensions must match the sprite");
        cancel();
        setSelection(owned);
        if (notify) options.changed();
      }, undefined);
    },
    copy,
    cut() {
      return attempt(() => {
        cancel();
        const image = copy();
        if (!image) return null;
        const target = { ...options.getTarget() };
        const { sprite, cel } = addressed(options.project, target);
        if (!cel) throw new Error("Cut requires an existing image cel");
        const selected = currentSelection() ?? createSelection(sprite.width, sprite.height, true);
        const bounds = selectionBounds(selected) as Rect;
        execute(
          {
            type: "ClearRegion",
            params: {
              target,
              context: { selection: serializeSelection(selected) },
              rect: { ...bounds, x: bounds.x - cel.x, y: bounds.y - cel.y },
            },
          },
          "Cut",
        );
        options.changed();
        return image;
      }, null);
    },
    paste(image, mode = "floating") {
      attempt(() => {
        if (!["floating", "layer", "sprite"].includes(mode))
          throw new TypeError("Unknown paste mode");
        const target = { ...options.getTarget() };
        const { sprite, palette } = addressed(options.project, target);
        const bounds = currentSelection()
          ? selectionBounds(currentSelection() as SelectionMask)
          : undefined;
        let source = clipboard;
        if (image !== undefined) {
          if (!image || !(image.data instanceof Uint8ClampedArray))
            throw new TypeError("Clipboard image requires exact RGBA bytes");
          const content = createRgbaBuffer(image.width, image.height, image.data);
          source = {
            content,
            membership: createIndexedBuffer(
              content.width,
              content.height,
              new Uint8Array(content.width * content.height).fill(1),
            ),
            palette,
            x: bounds?.x ?? 0,
            y: bounds?.y ?? 0,
          };
        }
        if (!source) throw new Error("Copy pixels first or paste a PNG from the system clipboard");
        const clip: Clipboard = {
          ...source,
          content: convert(source, sprite.colorMode, palette),
          membership: cloneBuffer(source.membership) as IndexedBuffer,
        };
        if (mode === "floating") {
          cancel();
          const seed = prepare(
            { type: "Batch", params: { commands: [] } },
            currentSelection(),
            "paste",
          );
          seed.clipboard = clip;
          show(placed(seed, clip, 0, 0));
          return;
        }
        const layer = createLayer({ name: "Pasted layer" });
        let next: CelTarget;
        let command: CommandData;
        if (mode === "layer") {
          const content = copyRegion(clip.content, {
            x: -clip.x,
            y: -clip.y,
            width: sprite.width,
            height: sprite.height,
          });
          if (!content) throw new Error("Pasted layer canvas is empty");
          next = { ...target, layerId: layer.id };
          command = batch([
            { type: "AddLayer", params: { spriteId: sprite.id, layer } },
            {
              type: "SetCel",
              params: { target: next, buffer: serializeBuffer(content), x: 0, y: 0 },
            },
          ]);
        } else {
          const created: Omit<ReturnType<typeof createSprite>, "tilemaps"> = createSprite({
            width: clip.content.width,
            height: clip.content.height,
            paletteId: palette.id,
            colorMode: sprite.colorMode,
            name: "Pasted sprite",
            layers: [layer],
            cels: [createCel({ layerId: layer.id, frameIndex: 0, buffer: clip.content })],
          });
          next = { spriteId: created.id, layerId: layer.id, frameIndex: 0 };
          command = {
            type: "AddSprite",
            params: {
              sprite: {
                ...created,
                cels: [
                  {
                    layerId: layer.id,
                    frameIndex: 0,
                    x: 0,
                    y: 0,
                    buffer: serializeBuffer(clip.content),
                  },
                ],
              },
            },
          };
        }
        execute(command, mode === "layer" ? "Paste as new layer" : "Paste as new sprite");
        pending = null;
        selection = null;
        options.activate?.(next);
        options.changed();
      }, undefined);
    },
    move(dx, dy, apply = false) {
      attempt(() => {
        const operation = validateTransformOperation({ type: "shift", dx, dy });
        fresh();
        if (pending?.kind === "paste" && pending.clipboard)
          show(placed(pending, pending.clipboard, dx, dy));
        else {
          if (pending?.kind === "transform") cancel();
          const source = pending ?? undefined;
          const target = source?.target ?? { ...options.getTarget() };
          const base = source?.base ?? options.project;
          const { sprite } = addressed(base, target);
          const selected = source ? source.before : currentSelection();
          const mask = selected ?? createSelection(sprite.width, sprite.height, true);
          const after = transformedSelection(base, target, mask, operation);
          const command: CommandData = {
            type: "Transform",
            params: { target, operation, scope: "selection", selection: serializeSelection(mask) },
          };
          show(prepare(command, after, "move", source));
        }
        if (apply) commit();
      }, undefined);
    },
    transform(operation) {
      attempt(() => {
        transform(operation);
        commit();
      }, undefined);
    },
    previewTransform(operation) {
      if (operation === null) cancel();
      else attempt(() => transform(operation), undefined);
    },
    commit,
    cancel,
    crop() {
      attempt(() => {
        cancel();
        const selected = currentSelection();
        const bounds = selected ? selectionBounds(selected) : undefined;
        if (!bounds) return;
        const { sprite } = addressed(options.project, options.getTarget());
        const commands: CommandData[] = sprite.cels.map((cel) => ({
          type: "MoveCel",
          params: {
            target: { spriteId: sprite.id, layerId: cel.layerId, frameIndex: cel.frameIndex },
            x: cel.x - bounds.x,
            y: cel.y - bounds.y,
          },
        }));
        commands.push({
          type: "ResizeCanvas",
          params: {
            spriteId: sprite.id,
            width: bounds.width,
            height: bounds.height,
            anchor: "top-left",
          },
        });
        execute(batch(commands), "Crop to selection");
        setSelection(null);
        options.changed();
      }, undefined);
    },
    trim() {
      attempt(() => {
        cancel();
        execute(
          { type: "TrimSprite", params: { spriteId: options.getTarget().spriteId } },
          "Trim sprite",
        );
        setSelection(null);
        options.changed();
      }, undefined);
    },
  };
}
