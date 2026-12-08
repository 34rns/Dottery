import type { Project, RefImage } from "@dottery/core";
import type { RasterImage } from "@dottery/core/formats";
import { useEffect, useRef, useState } from "react";
import { decodeReferenceAssetImage } from "./intake.js";

const MAX_PREVIEW_BYTES = 64 * 1024 * 1024;
type ReferenceImages = { images: Map<string, RasterImage>; error: string | null };

export function useReferenceImages(
  assets: Project["assets"],
  references: readonly RefImage[] | undefined,
  selectedId: string | null,
  hidden: boolean,
): ReferenceImages {
  const cached = useRef(new Map<string, RasterImage>());
  const [state, setState] = useState<ReferenceImages>(() => ({ images: new Map(), error: null }));
  useEffect(() => {
    let canceled = false;
    void (async () => {
      const images = new Map<string, RasterImage>();
      let error: string | null = null;
      let size = 0;
      for (const reference of references ?? []) {
        if ((hidden || !reference.visible) && reference.id !== selectedId) continue;
        const { assetId, sourceInfo } = reference;
        const asset = assets?.[assetId];
        if (!asset || images.has(assetId)) continue;
        try {
          const bytes = sourceInfo.width * sourceInfo.height * 4;
          if (size + bytes > MAX_PREVIEW_BYTES)
            throw new Error("Reference previews exceed 64 MiB. Hide or remove a large reference.");
          const previous = cached.current.get(assetId);
          const raster =
            previous?.width === sourceInfo.width && previous.height === sourceInfo.height
              ? previous
              : await decodeReferenceAssetImage(asset, sourceInfo);
          if (canceled) return;
          images.set(assetId, raster);
          size += bytes;
        } catch (cause) {
          error ??= cause instanceof Error ? cause.message : "Could not preview the reference.";
        }
      }
      if (!canceled) {
        cached.current = images;
        setState({ images, error });
      }
    })();
    return () => {
      canceled = true;
    };
  }, [assets, references, selectedId, hidden]);
  return state;
}
