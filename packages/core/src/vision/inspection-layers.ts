import { compositeLayers } from "../compositor/index.js";
import {
  exceedsRasterLayerLimit,
  type Layer,
  type PixelBuffer,
  type Project,
  type Sprite,
} from "../model/schemas.js";
import { integer, type Rect } from "../raster/internal.js";
import { INSPECTION_SIDE_LIMIT, renderInspectionSheet } from "./inspection-sheet.js";

const MAX_LAYERS = 24;
const MAX_PIXEL_VISITS = 16_777_216;
const MAX_VALIDATION_RECORDS = 4_194_304;

function guardLayerWork(
  sprite: Sprite,
  frame: number,
  selected: ReadonlySet<string>,
  region: Rect,
): void {
  const { layers, frames, cels, tags, tilemaps, references } = sprite;
  const passes = selected.size;
  const area = region.width * region.height;
  let records = 0;
  const chargeRecords = (count: number) => {
    records += count * passes;
    if (records > MAX_VALIDATION_RECORDS)
      throw new RangeError(
        "Layer sheet validation work exceeds 4,194,304 record visits; inspect fewer layers",
      );
  };
  chargeRecords(
    layers.length + frames.length + cels.length + tags.length + (references?.length ?? 0),
  );

  // Each isolated composite revalidates the full sprite, including out-of-frame planes.
  let indexedVisits = 0;
  const indexedPlanes = new Set<PixelBuffer["data"]>();
  const ownersByBacking = new Map<ArrayBufferLike, number>();
  const chargePlane = ({ data }: PixelBuffer, ownsBytes: boolean) => {
    if (ownsBytes) {
      const prior = ownersByBacking.get(data.buffer) ?? 0;
      chargeRecords(prior); // Every earlier ownership range on the same backing is compared.
      ownersByBacking.set(data.buffer, prior + 1);
    }
    if (sprite.colorMode === "indexed" && !indexedPlanes.has(data)) {
      indexedPlanes.add(data);
      indexedVisits += data.length * passes;
      if (indexedVisits > MAX_PIXEL_VISITS)
        throw new RangeError("Layer sheet exceeds indexed validation work; inspect fewer layers");
    }
  };

  const sourceVisits = new Map<string, number>();
  const leafCost = (x: number, y: number, width: number, height: number) => {
    const overlapWidth = Math.max(
      0,
      Math.min(x + width, region.x + region.width) - Math.max(x, region.x),
    );
    const overlapHeight = Math.max(
      0,
      Math.min(y + height, region.y + region.height) - Math.max(y, region.y),
    );
    return area + overlapWidth * overlapHeight;
  };
  for (const map of tilemaps ?? []) {
    chargeRecords(1 + map.cells.length + map.tiles.length);
    for (const tile of map.tiles) chargePlane(tile, true);
    sourceVisits.set(
      map.layerId,
      leafCost(0, 0, map.columns * map.tileWidth, map.rows * map.tileHeight),
    );
  }
  for (const cel of cels) {
    chargePlane(cel.buffer, cel.linkedTo === undefined);
    if (cel.frameIndex === frame)
      sourceVisits.set(cel.layerId, leafCost(cel.x, cel.y, cel.buffer.width, cel.buffer.height));
  }

  let visits = 0;
  const chargePixels = (count: number) => {
    visits += count;
    if (visits > MAX_PIXEL_VISITS)
      throw new RangeError(
        "Layer sheet composite work exceeds 16,777,216 pixel visits; inspect fewer layers or a smaller region",
      );
  };
  chargePixels(area * passes + indexedVisits); // Output copy and palette scans for every pass.

  const children = new Map<string | undefined, Layer[]>();
  for (const layer of layers) {
    const siblings = children.get(layer.parentId) ?? [];
    siblings.push(layer);
    children.set(layer.parentId, siblings);
  }
  const seen = new Set<string>();
  const subtreeCost = (layer: Layer, depth: number): number => {
    if (seen.has(layer.id)) throw new RangeError("Invalid layer hierarchy for inspection");
    if (depth > 128) throw new RangeError("Layer sheet exceeds layer depth 128");
    seen.add(layer.id);
    chargeRecords(depth); // Parent-chain validation is repeated even for hidden layers.
    let cost = layer.type === "group" ? area : (sourceVisits.get(layer.id) ?? 0);
    for (const child of children.get(layer.id) ?? []) {
      const childCost = subtreeCost(child, depth + 1);
      if (child.visible) cost += childCost;
    }
    if (layer.opacity === 0) cost = 0;
    // A selected root is forced visible. Its masks and other visible descendants still do work.
    if (selected.has(layer.id)) chargePixels(cost);
    return cost;
  };
  for (const root of children.get(undefined) ?? []) subtreeCost(root, 1);
  if (seen.size !== layers.length) throw new RangeError("Invalid layer hierarchy for inspection");
}

/** Show the root's contribution before applying its blend against another layer. */
export function renderLayerInspection(
  project: Project,
  spriteId: string,
  frame: number,
  options: { layers?: readonly string[]; region?: Rect; scale?: number } = {},
) {
  const sprite = project.sprites.find(({ id }) => id === spriteId);
  if (!sprite) throw new RangeError("Sprite does not exist");
  integer(frame, "frame", 0, sprite.frames.length - 1);
  if (exceedsRasterLayerLimit(sprite.layers, 4096))
    throw new RangeError("Layer sheet exceeds 4096 sprite layers");
  const drawable = sprite.layers.filter((layer) => layer.pins === undefined);
  const ids = options.layers ?? drawable.map(({ id }) => id);
  if (ids.length === 0 || ids.length > MAX_LAYERS)
    throw new RangeError("Inspect 1 to 24 layers at a time; supply a smaller layers list");
  const selected = new Set(ids);
  if (selected.size !== ids.length) throw new RangeError("Layer IDs must not repeat");
  const byId = new Map(drawable.map((layer, index) => [layer.id, { layer, index }]));
  const layers = ids.map((id) => {
    const entry = byId.get(id);
    if (!entry) throw new RangeError("Layer does not exist in the addressed sprite");
    return entry;
  });
  const region = options.region ?? { x: 0, y: 0, width: sprite.width, height: sprite.height };
  integer(region.x, "region x", 0, sprite.width - 1);
  integer(region.y, "region y", 0, sprite.height - 1);
  integer(region.width, "region width", 1, sprite.width - region.x);
  integer(region.height, "region height", 1, sprite.height - region.y);
  if (
    region.width > INSPECTION_SIDE_LIMIT ||
    region.height >= INSPECTION_SIDE_LIMIT ||
    region.width * region.height * layers.length > INSPECTION_SIDE_LIMIT ** 2
  )
    throw new RangeError("Layer sheet cannot fit at 1x; inspect fewer layers or a smaller region");
  guardLayerWork(sprite, frame, selected, region);
  const palette = project.palettes.find(({ id }) => id === sprite.paletteId);
  const cells = layers.map(({ layer, index }) => {
    const isolated =
      layer.visible && layer.blendMode === "normal"
        ? sprite
        : {
            ...sprite,
            // In isolation an erase mask would be invisible if blended over transparency.
            layers: sprite.layers.map((item) =>
              item === layer ? { ...item, visible: true, blendMode: "normal" as const } : item,
            ),
          };
    const { width, height, data } = compositeLayers(isolated, frame, [layer.id], {
      ...(palette ? { palette } : {}),
      ...(options.region ? { region: options.region } : {}),
    });
    return {
      label: `${index + 1} ${layer.name}`,
      image: { width, height, data },
      ...(options.scale === undefined ? {} : { scale: options.scale }),
    };
  });
  return {
    ...renderInspectionSheet(cells),
    layers: layers.map(({ layer }) => ({
      id: layer.id,
      name: layer.name,
      type: layer.type,
      visible: layer.visible,
      opacity: layer.opacity,
      blendMode: layer.blendMode,
    })),
  };
}
