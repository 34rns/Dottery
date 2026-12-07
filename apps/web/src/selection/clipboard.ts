import { decodePng, encodePng, type RasterImage } from "@dottery/core/formats";

export async function writeClipboardPng(image: RasterImage): Promise<void> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === "undefined")
    throw new Error("PNG clipboard access is unavailable in this browser");
  const bytes = encodePng(image);
  await navigator.clipboard.write([
    new ClipboardItem({ "image/png": new Blob([new Uint8Array(bytes)], { type: "image/png" }) }),
  ]);
}

export async function readClipboardPng(): Promise<RasterImage> {
  if (!navigator.clipboard?.read)
    throw new Error("PNG clipboard access is unavailable in this browser");
  const items = await navigator.clipboard.read();
  const item = items.find((entry) => entry.types.includes("image/png"));
  if (!item) throw new Error("Copy a PNG image before pasting, or use Paste internal");
  const blob = await item.getType("image/png");
  if (blob.size > 128 * 1024 * 1024) throw new Error("Clipboard PNG exceeds 128 MiB");
  const image = decodePng(new Uint8Array(await blob.arrayBuffer()));
  if (image.width > 2048 || image.height > 2048)
    throw new Error("Clipboard image must be at most 2048 × 2048 pixels");
  return image;
}
