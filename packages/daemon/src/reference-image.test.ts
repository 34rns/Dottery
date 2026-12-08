import { MAX_REFERENCE_ASSET_BYTES } from "@dottery/core";
import { encodePng } from "@dottery/core/formats";
import sharp from "sharp";
import { expect, test } from "vitest";
import { decodeReferenceImage, decodeReferenceSource } from "./reference-image.js";

const image = { width: 2, height: 1, data: new Uint8ClampedArray([8, 4, 2, 0, 10, 20, 30, 167]) };

test("the Node reference decoder preserves exact RGBA bytes from a PNG byte view", () => {
  const input = Buffer.concat([Buffer.of(123), encodePng(image), Buffer.of(9)]).subarray(1, -1);
  expect(decodeReferenceImage(input)).toEqual(image);
});

test("the Node reference decoder rejects invalid image bytes", () => {
  expect(() => decodeReferenceImage(new Uint8Array([1, 2, 3, 4]))).toThrow(/PNG/i);
});

test("the Node reference decoder checks the reference byte limit before parsing the codec", () => {
  expect(() => decodeReferenceImage(new Uint8Array(MAX_REFERENCE_ASSET_BYTES + 1))).toThrow(
    /reference image.*64 MiB/i,
  );
});

test("source decoding keeps PNG pixels exact and leaves the source byte view untouched", async () => {
  const original = encodePng(image);
  const input = Buffer.concat([Buffer.of(123), original, Buffer.of(9)]).subarray(1, -1);
  expect(await decodeReferenceSource(input)).toEqual({ mime: "image/png", image });
  expect(new Uint8Array(input)).toEqual(original);
});

test.each(["gif", "webp"] as const)(
  "source decoding reads only the first %s frame",
  async (type) => {
    const firstFrame = [255, 0, 0, 255];
    const input = sharp(Buffer.from([...firstFrame, 0, 0, 255, 255]), {
      raw: { width: 1, height: 2, channels: 4, pageHeight: 1 },
    });
    const bytes = await (type === "gif"
      ? input.gif({ delay: [60, 60] })
      : input.webp({ lossless: true, delay: [60, 60] })
    ).toBuffer();
    const original = Buffer.from(bytes);
    expect(await decodeReferenceSource(bytes, `image/${type}`)).toEqual({
      mime: `image/${type}`,
      image: { width: 1, height: 1, data: new Uint8ClampedArray(firstFrame) },
    });
    expect(bytes.equals(original)).toBe(true);
  },
);

test("source decoding rotates JPEG pixels and dimensions according to EXIF orientation", async () => {
  const bytes = await sharp(Buffer.from([255, 0, 0, 0, 0, 255]), {
    raw: { width: 2, height: 1, channels: 3 },
  })
    .withMetadata({ orientation: 6 })
    .jpeg({ quality: 100, chromaSubsampling: "4:4:4" })
    .toBuffer();
  const result = await decodeReferenceSource(bytes);
  expect(result.mime).toBe("image/jpeg");
  expect(result.image).toMatchObject({ width: 1, height: 2 });
  expect([...result.image.data]).toEqual([254, 0, 0, 255, 0, 0, 254, 255]);
});

test("a MIME claim cannot override missing or mismatched image magic", async () => {
  await expect(decodeReferenceSource(Buffer.from("<svg/>"), "image/png")).rejects.toThrow(
    /PNG, JPEG, WebP or GIF/i,
  );
  await expect(decodeReferenceSource(encodePng(image), "image/jpeg")).rejects.toThrow(/MIME/i);
  await expect(decodeReferenceSource(Buffer.from("RIFF\x04\x00\x00\x00WAVE"))).rejects.toThrow(
    /PNG, JPEG, WebP or GIF/i,
  );
});

test.each(["png", "jpeg", "webp", "gif"] as const)(
  "truncated %s data is rejected",
  async (type) => {
    const bytes = await sharp({ create: { width: 3, height: 2, channels: 3, background: "red" } })
      .toFormat(type)
      .toBuffer();
    await expect(decodeReferenceSource(bytes.subarray(0, -1))).rejects.toThrow();
  },
);

test("source decoding rejects bytes above the hard limit before sniffing", async () => {
  await expect(
    decodeReferenceSource(new Uint8Array(MAX_REFERENCE_ASSET_BYTES + 1)),
  ).rejects.toThrow(/64 MiB/i);
});

test.each([
  [16385, 1, /side/i],
  [4097, 4096, /pixel/i],
] as const)("source decoding caps native dimensions %i x %i", async (width, height, error) => {
  const bytes = await sharp({ create: { width, height, channels: 3, background: "red" } })
    .jpeg()
    .toBuffer();
  await expect(decodeReferenceSource(bytes)).rejects.toThrow(error);
});
