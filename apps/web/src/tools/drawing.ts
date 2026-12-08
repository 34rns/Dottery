import {
  cloneBuffer,
  createIndexedBuffer,
  type PixelBuffer,
  type Project,
  type RGBA,
  rgbaSchema,
} from "@dottery/core";
import {
  type CelTarget,
  type CommandData,
  createCommand,
  type DrawingContext,
  MAX_COMMANDS,
  type Patch,
} from "@dottery/core/commands";
import { type RasterImage, renderFrames } from "@dottery/core/formats";
import {
  ellipse,
  floodFill,
  getPixel,
  gradientFill,
  line,
  MAX_COORDINATE,
  type PixelColor,
  type Point,
  pixelPerfect,
  polyline,
  type Rect,
  rectangle,
  setPixel,
  stamp,
} from "@dottery/core/raster";
import { EditorCompositor } from "../canvas/composite.js";
import type { Tool, ToolSample, ToolSettings } from "./types.js";

const MAX_SAMPLES = 65_536;
const MAX_WORK = 16_777_216;
const CLEAR: RGBA = { r: 0, g: 0, b: 0, a: 0 };
const NAMES = new Set([
  "pan",
  "pencil",
  "eraser",
  "line",
  "rectangle",
  "ellipse",
  "fill",
  "picker",
  "gradient",
]);
type SetPixels = Extract<CommandData, { type: "SetPixels" }>;
type Center = Point & { size: number };
type Gesture = {
  settings: ToolSettings;
  context: DrawingContext | undefined;
  contextKey: string;
  target: CelTarget;
  buffer: PixelBuffer;
  offset: Point;
  samples: ToolSample[];
  secondary: boolean;
  dirty: boolean;
  command: CommandData | null;
  overlay: RasterImage | null;
  preview: Project;
  compositor: EditorCompositor;
  scratch: PixelBuffer;
  touched: Set<number>;
  processed: number;
  incremental: boolean;
};

function coordinate(value: number) {
  if (!Number.isSafeInteger(value) || Math.abs(value) > MAX_COORDINATE)
    throw new RangeError("Drawing coordinates must be integers within ±1000000");
}

function validateSample(sample: ToolSample, pressure: boolean) {
  coordinate(sample.x);
  coordinate(sample.y);
  if (!Number.isInteger(sample.button) || sample.button < -1 || sample.button > 2)
    throw new RangeError("Invalid drawing button");
  for (const modifier of [sample.shiftKey, sample.ctrlKey, sample.altKey])
    if (typeof modifier !== "boolean") throw new TypeError("Drawing modifiers must be boolean");
  if (pressure && (!Number.isFinite(sample.pressure) || sample.pressure < 0 || sample.pressure > 1))
    throw new RangeError("Drawing pressure must be in [0, 1]");
}

function captureColor({ r, g, b, a }: RGBA): RGBA {
  return rgbaSchema.parse({ r, g, b, a });
}

function captureSettings(settings: ToolSettings): ToolSettings {
  if (!NAMES.has(settings.name)) throw new TypeError("Unknown drawing tool");
  if (!Number.isInteger(settings.size) || settings.size < 1 || settings.size > 64)
    throw new RangeError("Brush size must be an integer in [1, 64]");
  if (settings.shape !== "square" && settings.shape !== "circle")
    throw new TypeError("Unknown brush shape");
  for (const flag of [settings.pixelPerfect, settings.pressure, settings.filled])
    if (typeof flag !== "boolean") throw new TypeError("Drawing settings must be boolean");
  return {
    ...settings,
    primary: captureColor(settings.primary),
    secondary: captureColor(settings.secondary),
  };
}

function sameColor(a: RGBA, b: RGBA) {
  return a.r === b.r && a.g === b.g && a.b === b.b && a.a === b.a;
}

function sameSettings(a: ToolSettings, b: ToolSettings) {
  return (
    a.name === b.name &&
    a.size === b.size &&
    a.shape === b.shape &&
    a.pixelPerfect === b.pixelPerfect &&
    a.pressure === b.pressure &&
    a.filled === b.filled &&
    sameColor(a.primary, b.primary) &&
    sameColor(a.secondary, b.secondary)
  );
}

function constrain(from: Point, to: Point): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const direction = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
  const distance = Math.max(Math.abs(dx), Math.abs(dy));
  return {
    x: from.x + Math.round(Math.cos((direction * Math.PI) / 4)) * distance,
    y: from.y + Math.round(Math.sin((direction * Math.PI) / 4)) * distance,
  };
}

function shapeRect(from: Point, to: ToolSample): Rect {
  let dx = to.x - from.x;
  let dy = to.y - from.y;
  if (to.shiftKey) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = (dx < 0 ? -1 : 1) * side;
    dy = (dy < 0 ? -1 : 1) * side;
  }
  return to.ctrlKey
    ? {
        x: from.x - Math.abs(dx),
        y: from.y - Math.abs(dy),
        width: 2 * Math.abs(dx) + 1,
        height: 2 * Math.abs(dy) + 1,
      }
    : {
        x: Math.min(from.x, from.x + dx),
        y: Math.min(from.y, from.y + dy),
        width: Math.abs(dx) + 1,
        height: Math.abs(dy) + 1,
      };
}

/** Center ordering uses the core's canonical major-axis half-tie rule, then core owns stamping.
 * Pressure interpolates between samples; only the final brush size is rounded to an integer.
 */
function interpolatedCenters(
  points: readonly ToolSample[],
  settings: ToolSettings,
  limit = MAX_SAMPLES,
): Center[] {
  const centers: Center[] = [];
  const add = (x: number, y: number, pressure: number) => {
    const size = settings.pressure ? 1 + Math.round(pressure * (settings.size - 1)) : settings.size;
    const previous = centers.at(-1);
    if (previous?.x === x && previous.y === y) {
      previous.size = Math.max(previous.size, size);
      return;
    }
    if (centers.length >= limit)
      throw new RangeError(`Interpolated stroke exceeds ${limit} samples`);
    centers.push({ x, y, size });
  };
  const first = points[0];
  if (!first) return centers;
  add(first.x, first.y, first.pressure);
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1] as ToolSample;
    const b = points[index] as ToolSample;
    const horizontal = Math.abs(b.x - a.x) >= Math.abs(b.y - a.y);
    const reversed = horizontal ? a.x > b.x : a.y > b.y;
    const start = reversed ? b : a;
    const end = reversed ? a : b;
    const major = horizontal ? end.x - start.x : end.y - start.y;
    const delta = horizontal ? end.y - start.y : end.x - start.x;
    if (major + centers.length > limit)
      throw new RangeError(`Interpolated stroke exceeds ${limit} samples`);
    if (major === 0) {
      add(b.x, b.y, b.pressure);
      continue;
    }
    for (let step = 1; step <= major; step++) {
      const i = reversed ? major - step : step;
      const minor = Math.floor((i * Math.abs(delta) + Math.floor(major / 2)) / major);
      add(
        start.x + (horizontal ? i : Math.sign(delta) * minor),
        start.y + (horizontal ? Math.sign(delta) * minor : i),
        a.pressure + ((b.pressure - a.pressure) * step) / major,
      );
    }
  }
  if (!settings.pixelPerfect) return centers;
  let index = 0;
  return pixelPerfect(centers).map((point) => {
    while (centers[index]?.x !== point.x || centers[index]?.y !== point.y) index++;
    return { ...point, size: (centers[index++] as Center).size };
  });
}

function rasterize(
  gesture: Gesture,
  color: PixelColor,
  other: PixelColor,
  incremental = false,
): { buffer: PixelBuffer; changed: Set<number> } {
  const { settings, buffer: original, offset, samples } = gesture;
  const buffer = gesture.scratch;
  if (!incremental)
    for (const index of gesture.touched)
      setPixel(
        buffer,
        index % buffer.width,
        Math.floor(index / buffer.width),
        getPixel(original, index % buffer.width, Math.floor(index / buffer.width)) as PixelColor,
      );
  const changed = new Set<number>();
  const add = (indices: Set<number>) => {
    for (const index of indices) changed.add(index);
  };
  const points = (incremental ? samples.slice(Math.max(0, gesture.processed - 1)) : samples).map(
    (sample) => ({
      ...sample,
      x: sample.x - offset.x,
      y: sample.y - offset.y,
    }),
  );
  const first = points[0] as ToolSample;
  const last = points.at(-1) as ToolSample;
  const brush = { kind: settings.shape, size: settings.size };
  switch (settings.name) {
    case "pencil":
    case "eraser": {
      const path = last.shiftKey ? [first, { ...last, ...constrain(first, last) }] : points;
      if (!settings.pressure && !settings.pixelPerfect)
        add(polyline(buffer, path, color, { brush }));
      else {
        const centers = interpolatedCenters(path, settings);
        if (centers.reduce((work, center) => work + center.size ** 2, 0) > MAX_WORK)
          throw new RangeError("Stroke exceeds 16777216 stamp-pixel visits");
        for (let i = 0; i < centers.length; ) {
          const size = (centers[i] as Center).size;
          const group: Point[] = [];
          do {
            group.push(centers[i++] as Center);
          } while (centers[i]?.size === size);
          add(polyline(buffer, group, color, { brush: { kind: settings.shape, size } }));
        }
      }
      break;
    }
    case "line":
      add(
        line(buffer, first, last.shiftKey ? constrain(first, last) : last, color, {
          brush: {
            ...brush,
            size: settings.pressure
              ? 1 + Math.round(last.pressure * (settings.size - 1))
              : settings.size,
          },
        }),
      );
      break;
    case "rectangle":
    case "ellipse":
      add(
        (settings.name === "rectangle" ? rectangle : ellipse)(
          buffer,
          shapeRect(first, last),
          color,
          {
            filled: settings.filled,
          },
        ),
      );
      break;
    case "fill":
      add(floodFill(buffer, first, color));
      break;
    case "gradient":
      add(
        gradientFill(
          buffer,
          { x: 0, y: 0, width: buffer.width, height: buffer.height },
          first,
          last,
          color,
          other,
        ),
      );
      break;
  }
  return { buffer, changed };
}

function diffCommand(
  gesture: Gesture,
  buffer: PixelBuffer,
  indices: Iterable<number>,
  original = gesture.buffer,
): CommandData | null {
  const channels = buffer.colorMode === "rgba" ? 4 : 1;
  const commands: SetPixels[] = [];
  let pixels: SetPixels["params"]["pixels"] = [];
  for (const index of [...indices].sort((a, b) => a - b)) {
    let changed = false;
    for (let channel = 0; channel < channels; channel++)
      if (buffer.data[index * channels + channel] !== original.data[index * channels + channel])
        changed = true;
    if (!changed) continue;
    pixels.push({
      x: index % buffer.width,
      y: Math.floor(index / buffer.width),
      color: getPixel(buffer, index % buffer.width, Math.floor(index / buffer.width)) as PixelColor,
    });
    if (pixels.length === MAX_SAMPLES) {
      commands.push({ type: "SetPixels", params: { target: gesture.target, pixels } });
      pixels = [];
    }
  }
  if (pixels.length)
    commands.push({ type: "SetPixels", params: { target: gesture.target, pixels } });
  if (commands.length === 0) return null;
  if (commands.length >= MAX_COMMANDS)
    throw new RangeError("Drawing Batch exceeds the command limit");
  return commands.length === 1
    ? (commands[0] as SetPixels)
    : { type: "Batch", params: { commands } };
}

function batch(commands: CommandData[]): CommandData {
  if (commands.length >= MAX_COMMANDS)
    throw new RangeError("Drawing Batch exceeds the command limit");
  return commands.length === 1
    ? (commands[0] as CommandData)
    : { type: "Batch", params: { commands } };
}

function mappedCommand(gesture: Gesture, color: PixelColor, other: PixelColor): CommandData {
  const { settings, target } = gesture;
  const context = gesture.context as DrawingContext;
  const params = { target, context };
  const points = gesture.samples.map((sample) => ({
    ...sample,
    x: sample.x - gesture.offset.x,
    y: sample.y - gesture.offset.y,
  }));
  const first = points[0] as ToolSample;
  const last = points.at(-1) as ToolSample;
  const symmetry = context.symmetry;
  const orbit =
    symmetry?.mode === "radial"
      ? symmetry.count
      : symmetry?.mode === "both"
        ? 4
        : symmetry && symmetry.mode !== "none"
          ? 2
          : 1;
  const reserve = (work: number) => {
    if (work * orbit > MAX_WORK)
      throw new RangeError("Drawing exceeds 16777216 mapped sample visits");
  };
  const drawLine = (from: Point, to: Point, size: number): CommandData => ({
    type: "DrawLine",
    params: {
      ...params,
      from: { x: from.x, y: from.y },
      to: { x: to.x, y: to.y },
      color,
      options: { brush: { kind: settings.shape, size } },
    },
  });
  switch (settings.name) {
    case "line":
      return drawLine(
        first,
        last.shiftKey ? constrain(first, last) : last,
        settings.pressure ? 1 + Math.round(last.pressure * (settings.size - 1)) : settings.size,
      );
    case "rectangle":
    case "ellipse":
      return {
        type: settings.name === "rectangle" ? "DrawRect" : "DrawEllipse",
        params: {
          ...params,
          rect: shapeRect(first, last),
          color,
          options: { filled: settings.filled },
        },
      };
    case "fill":
      return { type: "FloodFill", params: { ...params, seed: { x: first.x, y: first.y }, color } };
  }
  const commands: CommandData[] = [];
  let pixels: SetPixels["params"]["pixels"] = [];
  const flush = () => {
    if (!pixels.length) return;
    commands.push({ type: "SetPixels", params: { ...params, pixels } });
    pixels = [];
  };
  const add = (x: number, y: number, value: PixelColor) => {
    coordinate(x);
    coordinate(y);
    pixels.push({ x, y, color: value });
    if (pixels.length === MAX_SAMPLES) flush();
  };
  if (settings.name === "gradient") {
    const buffer = gesture.buffer;
    reserve(buffer.width * buffer.height);
    const gradient = rasterize(gesture, color, other).buffer;
    // Full coverage preserves dither phase and same-color sources at mapped destinations.
    for (let y = 0; y < buffer.height; y++)
      for (let x = 0; x < buffer.width; x++) add(x, y, getPixel(gradient, x, y) as PixelColor);
  } else {
    const path = last.shiftKey ? [first, { ...last, ...constrain(first, last) }] : points;
    if (!settings.pressure && !settings.pixelPerfect && path.length <= 2)
      return drawLine(first, path.at(-1) as Point, settings.size);
    const centers = interpolatedCenters(
      path,
      settings,
      settings.pressure || settings.pixelPerfect
        ? MAX_SAMPLES
        : Math.floor(MAX_WORK / orbit / settings.size ** 2),
    );
    reserve(centers.reduce((work, center) => work + center.size ** 2, 0));
    const footprints = new Map<number, Point[]>();
    const covered = new Set<number>();
    const stride = 2 * MAX_COORDINATE + 1;
    for (const center of centers) {
      let footprint = footprints.get(center.size);
      if (!footprint) {
        const mask = createIndexedBuffer(center.size, center.size);
        const half = Math.floor(center.size / 2);
        const indices = stamp(mask, { x: half, y: half }, 1, {
          kind: settings.shape,
          size: center.size,
        });
        footprint = [...indices].map((index) => ({
          x: (index % center.size) - half,
          y: Math.floor(index / center.size) - half,
        }));
        footprints.set(center.size, footprint);
      }
      // Stamp only detached coverage; core commands map original, unclipped source coordinates.
      for (const point of footprint) {
        const x = center.x + point.x;
        const y = center.y + point.y;
        coordinate(x);
        coordinate(y);
        const key = (y + MAX_COORDINATE) * stride + x + MAX_COORDINATE;
        if (covered.has(key)) continue;
        covered.add(key);
        add(x, y, color);
      }
    }
  }
  flush();
  return batch(commands);
}

/** Only the addressed shared owner is writable in this detached pixel-only project. */
function previewProject(project: Project, target: CelTarget): Project {
  const sprite = project.sprites.find((entry) => entry.id === target.spriteId);
  const cel = sprite?.cels.find(
    (entry) => entry.layerId === target.layerId && entry.frameIndex === target.frameIndex,
  );
  if (!sprite || !cel) throw new Error("Drawing target no longer exists");
  const buffer = cloneBuffer(cel.buffer);
  const detached = {
    ...sprite,
    layers: sprite.layers.map((layer) => ({ ...layer })),
    cels: sprite.cels.map((entry) => ({
      ...entry,
      buffer: entry.buffer.data === cel.buffer.data ? buffer : entry.buffer,
    })),
  };
  return {
    ...project,
    sprites: project.sprites.map((entry) => (entry === sprite ? detached : entry)),
  };
}

function previewBuffer(active: Gesture): PixelBuffer {
  const cel = active.preview.sprites
    .find((sprite) => sprite.id === active.target.spriteId)
    ?.cels.find(
      (cel) => cel.layerId === active.target.layerId && cel.frameIndex === active.target.frameIndex,
    );
  if (!cel) throw new Error("Drawing preview target no longer exists");
  return cel.buffer;
}

export function createDrawingTool(options: {
  project: Project;
  target: CelTarget;
  getSettings: () => ToolSettings;
  getContext?: () => DrawingContext;
  commit: (command: CommandData, label: string) => void;
  pick: (color: RGBA, secondary: boolean) => void;
  error: (message: string) => void;
}): Tool {
  let gesture: Gesture | null = null;
  const cancel = () => {
    gesture = null;
  };
  const fail = (error: unknown) => {
    cancel();
    options.error(error instanceof Error ? error.message : "Drawing failed");
  };
  const captureContext = (target: CelTarget): DrawingContext | undefined => {
    if (!options.getContext) return undefined;
    const command = createCommand({
      type: "SetPixels",
      params: {
        target,
        pixels: [],
        context: options.getContext(),
      },
    });
    if (command.type !== "SetPixels") throw new Error("Invalid drawing context");
    const captured = command.params.context as DrawingContext;
    const sprite = options.project.sprites.find((sprite) => sprite.id === target.spriteId);
    if (
      captured.selection &&
      (captured.selection.width !== sprite?.width || captured.selection.height !== sprite?.height)
    )
      throw new RangeError("Selection dimensions must match the sprite");
    const selection = captured.selection;
    const context: DrawingContext = {
      ...(selection === undefined
        ? {}
        : {
            selection: {
              width: selection.width,
              height: selection.height,
              encoding: selection.encoding,
              data: selection.data,
            },
          }),
      ...(captured.symmetry === undefined || captured.symmetry.mode === "none"
        ? {}
        : { symmetry: captured.symmetry }),
      ...(captured.tile === undefined || captured.tile === "none" ? {} : { tile: captured.tile }),
    };
    return Object.keys(context).length ? context : undefined;
  };
  const current = () => {
    try {
      if (
        gesture &&
        (!sameSettings(gesture.settings, options.getSettings()) ||
          (JSON.stringify(captureContext(gesture.target)) ?? "") !== gesture.contextKey)
      )
        cancel();
    } catch (error) {
      fail(error);
    }
    return gesture;
  };
  const paletteFor = (target: CelTarget) => {
    const sprite = options.project.sprites.find((sprite) => sprite.id === target.spriteId);
    const palette = options.project.palettes.find((palette) => palette.id === sprite?.paletteId);
    if (!palette) throw new Error("Drawing palette does not exist");
    return palette;
  };
  const colorFor = (active: Gesture, color: RGBA): PixelColor => {
    if (active.buffer.colorMode === "rgba") return color;
    const index = paletteFor(active.target).colors.findIndex((entry) => sameColor(entry, color));
    if (index < 0) throw new Error("Indexed drawing color must be an existing palette entry");
    return index;
  };
  const pick = (sample: ToolSample) => {
    const sprite = options.project.sprites.find((sprite) => sprite.id === options.target.spriteId);
    if (!sprite) throw new Error("Drawing sprite does not exist");
    if (sample.x < 0 || sample.y < 0 || sample.x >= sprite.width || sample.y >= sprite.height)
      return;
    const image = renderFrames(options.project, sprite.id, {
      frames: [options.target.frameIndex],
    })[0]?.image;
    if (!image) throw new Error("Drawing frame does not exist");
    const offset = (sample.y * image.width + sample.x) * 4;
    let color = {
      r: image.data[offset] as number,
      g: image.data[offset + 1] as number,
      b: image.data[offset + 2] as number,
      a: image.data[offset + 3] as number,
    };
    if (sprite.colorMode === "indexed") {
      const colors = paletteFor(options.target).colors;
      let best = 0;
      let distance = Infinity;
      for (const [index, entry] of colors.entries()) {
        if (color.a === 0 ? index !== 0 : index === 0 || entry.a === 0) continue;
        const candidate =
          (color.r - entry.r) ** 2 +
          (color.g - entry.g) ** 2 +
          (color.b - entry.b) ** 2 +
          (color.a - entry.a) ** 2;
        if (candidate < distance) {
          best = index;
          distance = candidate;
        }
      }
      const entry = colors[best] as RGBA;
      color = { r: entry.r, g: entry.g, b: entry.b, a: entry.a };
    }
    options.pick(color, sample.button === 2);
  };
  const append = (active: Gesture, sample: ToolSample) => {
    validateSample(sample, active.settings.pressure);
    coordinate(sample.x - active.offset.x);
    coordinate(sample.y - active.offset.y);
    const previous = active.samples.at(-1);
    if (
      previous &&
      previous.x === sample.x &&
      previous.y === sample.y &&
      previous.shiftKey === sample.shiftKey &&
      previous.ctrlKey === sample.ctrlKey &&
      (!active.settings.pressure || previous.pressure === sample.pressure)
    )
      return;
    if (active.samples.length >= MAX_SAMPLES)
      throw new RangeError("Drawing exceeds 65536 input samples");
    active.samples.push({ ...sample });
    active.dirty = true;
  };
  const prepare = (active: Gesture) => {
    if (!active.dirty) return;
    const { settings } = active;
    const primary = active.secondary ? settings.secondary : settings.primary;
    const secondary = active.secondary ? settings.primary : settings.secondary;
    const color =
      settings.name === "eraser"
        ? active.buffer.colorMode === "indexed"
          ? 0
          : CLEAR
        : colorFor(active, primary);
    const other = settings.name === "gradient" ? colorFor(active, secondary) : color;
    const last = active.samples.at(-1) as ToolSample;
    const pendingSamples = settings.pressure
      ? active.samples.slice(Math.max(0, active.processed - 1))
      : [];
    const pressureAtSamePoint = pendingSamples.some((point, index) => {
      const previous = pendingSamples[index - 1];
      return (
        previous &&
        previous.x === point.x &&
        previous.y === point.y &&
        previous.pressure !== point.pressure
      );
    });
    const extending =
      (settings.name === "pencil" || settings.name === "eraser") &&
      !settings.pixelPerfect &&
      !last.shiftKey &&
      !pressureAtSamePoint;
    const incremental = extending && active.incremental;
    const changes: Patch["changes"] = [];
    if (!incremental && active.touched.size) {
      const reset = diffCommand(active, active.buffer, active.touched, previewBuffer(active));
      if (reset) changes.push(...createCommand(reset).apply(active.preview).changes);
    }
    let command: CommandData | null;
    if (active.context) {
      command = mappedCommand(
        incremental
          ? { ...active, samples: active.samples.slice(Math.max(0, active.processed - 1)) }
          : active,
        color,
        other,
      );
    } else {
      const raster = rasterize(active, color, other, incremental);
      command = diffCommand(active, raster.buffer, raster.changed, previewBuffer(active));
    }
    if (command) changes.push(...createCommand(command).apply(active.preview).changes);
    if (!incremental) active.touched.clear();
    for (const change of changes)
      if (change.kind === "pixels")
        for (const pixel of change.pixels) active.touched.add(pixel.index);
    const buffer = previewBuffer(active);
    // Remove reverted pixels without scanning unchanged cel storage.
    for (const change of changes)
      if (change.kind === "pixels")
        for (const pixel of change.pixels) {
          const x = pixel.index % buffer.width,
            y = Math.floor(pixel.index / buffer.width);
          const a = getPixel(buffer, x, y),
            b = getPixel(active.buffer, x, y);
          if (typeof a === "number" ? a === b : typeof b !== "number" && a && b && sameColor(a, b))
            active.touched.delete(pixel.index);
        }
    active.command = active.touched.size ? (command ?? active.command) : null;
    if (changes.length) {
      const patch: Patch = { version: 1, projectId: active.preview.id, changes };
      const rendered = active.compositor.render(
        active.preview,
        active.target.spriteId,
        active.target.frameIndex,
        patch,
      );
      active.overlay = active.touched.size ? rendered.image : null;
    }
    active.incremental = extending;
    active.processed = active.samples.length;
    active.dirty = false;
  };
  return {
    get active() {
      return options.getSettings().name !== "pan";
    },
    get drawing() {
      return current() !== null;
    },
    onPointerDown(sample) {
      if (
        gesture ||
        (options.getSettings().name === "pan" && !sample.altKey) ||
        (sample.button !== 0 && sample.button !== 2)
      )
        return false;
      try {
        const settings = captureSettings(options.getSettings());
        validateSample(sample, settings.pressure);
        if (sample.altKey || settings.name === "picker") {
          pick(sample);
          return true;
        }
        const target = { ...options.target };
        const sprite = options.project.sprites.find((sprite) => sprite.id === target.spriteId);
        const layer = sprite?.layers.find((layer) => layer.id === target.layerId);
        const cel = sprite?.cels.find(
          (cel) => cel.layerId === target.layerId && cel.frameIndex === target.frameIndex,
        );
        if (layer?.type !== "image" || !cel)
          throw new Error("Drawing requires an existing image cel");
        coordinate(sample.x - cel.x);
        coordinate(sample.y - cel.y);
        const context = captureContext(target);
        const preview = previewProject(options.project, target);
        const compositor = new EditorCompositor();
        compositor.render(preview, target.spriteId, target.frameIndex);
        gesture = {
          settings,
          context,
          contextKey: JSON.stringify(context) ?? "",
          target,
          buffer: cloneBuffer(cel.buffer),
          offset: { x: cel.x, y: cel.y },
          samples: [{ ...sample }],
          secondary: sample.button === 2,
          dirty: true,
          command: null,
          overlay: null,
          preview,
          compositor,
          scratch: cloneBuffer(cel.buffer),
          touched: new Set(),
          processed: 0,
          incremental: false,
        };
        return true;
      } catch (error) {
        fail(error);
        return false;
      }
    },
    onPointerMove(sample) {
      const active = current();
      if (!active) return;
      try {
        append(active, sample);
      } catch (error) {
        fail(error);
      }
    },
    onPointerUp(sample) {
      const active = current();
      if (!active || sample.button !== (active.secondary ? 2 : 0)) return;
      try {
        validateSample(sample, active.settings.pressure);
        // A zero-pressure release ends contact; retain brush pressure with the release geometry.
        append(
          active,
          active.settings.pressure &&
            sample.pressure === 0 &&
            (active.settings.name === "line" ||
              active.settings.name === "pencil" ||
              active.settings.name === "eraser")
            ? { ...sample, pressure: (active.samples.at(-1) as ToolSample).pressure }
            : sample,
        );
        prepare(active);
        if (active.command || active.incremental) {
          const { settings } = active;
          const primary = active.secondary ? settings.secondary : settings.primary;
          const secondary = active.secondary ? settings.primary : settings.secondary;
          const color =
            settings.name === "eraser"
              ? active.buffer.colorMode === "indexed"
                ? 0
                : CLEAR
              : colorFor(active, primary);
          // Recheck the complete raster work guard once at release, never per preview sample.
          if (!active.context && active.incremental) rasterize(active, color, color);
          const command = active.context
            ? mappedCommand(
                active,
                color,
                settings.name === "gradient" ? colorFor(active, secondary) : color,
              )
            : diffCommand(active, previewBuffer(active), active.touched);
          active.command = active.touched.size ? command : null;
        }
        cancel();
        if (active.command)
          options.commit(
            active.command,
            active.settings.name === "fill"
              ? "Fill"
              : `${active.settings.name[0]?.toUpperCase()}${active.settings.name.slice(1)}`,
          );
      } catch (error) {
        fail(error);
      }
    },
    onKey(key) {
      if (key !== "Escape" || !gesture) return false;
      cancel();
      return true;
    },
    drawOverlay() {
      const active = current();
      if (!active) return null;
      try {
        prepare(active);
        return active.overlay;
      } catch (error) {
        fail(error);
        return null;
      }
    },
    cancel,
  };
}
