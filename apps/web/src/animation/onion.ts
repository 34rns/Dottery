import type { Palette, Sprite } from "@dottery/core";
import { hexToRgba } from "@dottery/core/color";
import { composite } from "@dottery/core/compositor";
import type { RasterImage } from "@dottery/core/formats";
import { blit } from "@dottery/core/raster";
import type { OnionSettings } from "./types.js";

/** Owned display pixels only; exclusions never remove owners from the source link graph. */
export function renderOnion(
  sprite: Sprite,
  palette: Palette,
  frameIndex: number,
  settings: OnionSettings,
): RasterImage {
  for (const value of [settings.previous, settings.next]) {
    if (!Number.isInteger(value) || value < 0 || value > 32)
      throw new RangeError("Onion frame counts must be whole numbers from 0 to 32.");
  }
  if (!Number.isInteger(settings.opacity) || settings.opacity < 0 || settings.opacity > 255)
    throw new RangeError("Onion opacity must be a byte from 0 to 255.");
  if (settings.position !== "under" && settings.position !== "over")
    throw new RangeError("Choose under or over for onion placement.");
  const previousTint = hexToRgba(settings.previousTint);
  const nextTint = hexToRgba(settings.nextTint);
  const count =
    Math.min(frameIndex, settings.previous) +
    Math.min(sprite.frames.length - frameIndex - 1, settings.next);
  const enabled = settings.enabled && settings.opacity > 0 && count > 0;
  if (enabled && (count + 4) * sprite.width * sprite.height * 4 > 64 * 1024 * 1024)
    throw new RangeError(
      "Onion display exceeds its 64 MiB allocation bound; reduce frame counts or canvas size.",
    );
  const current = composite(sprite, frameIndex, { palette });
  if (!enabled) return { width: current.width, height: current.height, data: current.data };
  const excluded = new Set(settings.excludedLayers);
  const filtered = {
    ...sprite,
    layers: sprite.layers.map((layer) =>
      excluded.has(layer.id) ? { ...layer, visible: false } : layer,
    ),
  };
  // Precompose neighbors into one detached RGBA layer; no current cel means core renders ghosts alone.
  const layer = {
    id: "onion-display",
    name: "Onion display",
    type: "image" as const,
    visible: true,
    locked: false,
    opacity: 255,
    blendMode: "normal" as const,
  };
  const cels: Sprite["cels"] = [];
  for (
    let index = Math.max(0, frameIndex - settings.previous);
    index <= Math.min(sprite.frames.length - 1, frameIndex + settings.next);
    index++
  ) {
    if (index !== frameIndex)
      cels.push({
        layerId: layer.id,
        frameIndex: index,
        x: 0,
        y: 0,
        buffer: composite(filtered, index, { palette }),
      });
  }
  const transport: Sprite = { ...sprite, colorMode: "rgba", layers: [layer], cels };
  const ghosts = composite(transport, frameIndex, {
    onionSkin: {
      previous: settings.previous,
      next: settings.next,
      opacity: settings.opacity,
      previousTint,
      nextTint,
    },
  });
  const result = settings.position === "under" ? ghosts : current;
  blit(result, settings.position === "under" ? current : ghosts, 0, 0);
  return { width: result.width, height: result.height, data: result.data };
}
