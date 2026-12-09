import type { CanvasProposal } from "@dottery/core";
import { decodePng, type RasterImage } from "@dottery/core/formats";

export type ProposalPreviewMode = "ghost" | "before" | "after";

export function readProposalImages(
  { before, after }: Pick<CanvasProposal, "before" | "after">,
  width: number,
  height: number,
): Record<ProposalPreviewMode, RasterImage> | null {
  function read(source: string) {
    const bytes = Uint8Array.from(atob(source.slice("data:image/png;base64,".length)), (char) =>
      char.charCodeAt(0),
    );
    if (bytes.length < 24) throw new Error("Missing PNG dimensions");
    const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (header.getUint32(16) !== width || header.getUint32(20) !== height)
      throw new Error("Preview must match the sprite dimensions");
    return decodePng(bytes);
  }

  if (!before || !after) return null;
  try {
    const original = read(before);
    const proposed = read(after);
    const data = new Uint8ClampedArray(original.data.length);
    // Blend in premultiplied RGBA so erasures fade to the checker and unchanged pixels stay exact.
    for (let offset = 0; offset < data.length; offset += 4) {
      const oldAlpha = original.data[offset + 3] ?? 0;
      const newAlpha = proposed.data[offset + 3] ?? 0;
      const total = oldAlpha + newAlpha;
      if (total === 0) continue;
      data[offset + 3] = Math.round(total / 2);
      for (let channel = offset; channel < offset + 3; channel++)
        data[channel] = Math.round(
          ((original.data[channel] ?? 0) * oldAlpha + (proposed.data[channel] ?? 0) * newAlpha) /
            total,
        );
    }
    return { before: original, after: proposed, ghost: { width, height, data } };
  } catch {
    return null;
  }
}
