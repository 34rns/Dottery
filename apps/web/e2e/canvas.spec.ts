import { decodePng } from "@dottery/core/formats";
import { expect, test } from "@playwright/test";

const COLORS = [
  [255, 0, 0],
  [0, 255, 0],
  [0, 0, 255],
  [255, 255, 255],
  [0, 255, 255],
  [255, 0, 255],
  [255, 255, 0],
  [0, 0, 0],
  [255, 128, 0],
  [128, 0, 255],
  [0, 128, 128],
  [128, 128, 128],
  [32, 64, 96],
  [96, 160, 32],
  [224, 192, 160],
  [64, 32, 16],
];

for (const [dpr, zoom] of [
  [1, 16],
  [1.25, 16],
  [1.5, 16],
  [1.75, 16],
  [2, 16],
  [1.1, 16],
  [1.25, 1],
  [1.5, 64],
] as const) {
  test(`4x4 at zoom${zoom} has exact full cells and borders at DPR ${dpr}`, async ({ browser }) => {
    const context = await browser.newContext({
      viewport: { width: 1101, height: 801 },
      deviceScaleFactor: dpr,
    });
    try {
      const page = await context.newPage();
      await page.addInitScript(() => {
        const observer = new MutationObserver(() => {
          if (!document.head) return;
          const style = document.createElement("style");
          style.textContent =
            ".canvas-workspace { margin-left: 0.375px !important; margin-top: 0.375px !important; }";
          document.head.append(style);
          observer.disconnect();
        });
        observer.observe(document, { childList: true, subtree: true });
      });
      const errors: string[] = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await page.goto(`/?fixture=4x4&zoom=${zoom}`);
      const canvas = page.getByTestId("sprite-canvas");
      await expect(canvas).toBeVisible();
      await page.getByLabel("Pixel grid", { exact: true }).uncheck();
      await page.mouse.move(5, 5);
      await expect(canvas).toHaveAttribute("data-zoom", String(zoom));
      const box = await canvas.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const target = element as HTMLCanvasElement;
        return {
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
          backingWidth: target.width,
          backingHeight: target.height,
          originX: Number(target.dataset.originX),
          originY: Number(target.dataset.originY),
        };
      });
      expect(Math.abs(box.x * dpr - Math.round(box.x * dpr))).toBeLessThan(0.025);
      expect(Math.abs(box.y * dpr - Math.round(box.y * dpr))).toBeLessThan(0.025);
      expect(Math.abs(box.width * dpr - box.backingWidth)).toBeLessThan(0.025);
      expect(Math.abs(box.height * dpr - box.backingHeight)).toBeLessThan(0.025);
      const scale = Math.max(1, Math.round(zoom * dpr));
      const ruler = Math.round(20 * dpr);
      const left =
        Math.round(box.x * dpr) + ruler + Math.round((box.backingWidth - ruler - 4 * scale) / 2);
      const top =
        Math.round(box.y * dpr) + ruler + Math.round((box.backingHeight - ruler - 4 * scale) / 2);
      const screenshot = decodePng(await page.screenshot({ scale: "device" }));
      const actual: number[] = [];
      const expected: number[] = [];
      for (let y = 0; y < 4 * scale; y++) {
        for (let x = 0; x < 4 * scale; x++) {
          const offset = ((top + y) * screenshot.width + left + x) * 4;
          actual.push(...screenshot.data.subarray(offset, offset + 4));
          const color = COLORS[Math.floor(y / scale) * 4 + Math.floor(x / scale)];
          if (!color) throw new Error("Missing literal color fixture");
          expected.push(...color, 255);
        }
      }
      // Every pixel includes cell centers and complete runs on both sides of each border.
      const mismatch = actual.findIndex((value, index) => value !== expected[index]);
      expect(
        mismatch < 0
          ? null
          : {
              x: Math.floor(mismatch / 4) % (4 * scale),
              y: Math.floor(mismatch / (4 * 4 * scale)),
              actual: actual.slice(mismatch - (mismatch % 4), mismatch - (mismatch % 4) + 4),
              expected: expected.slice(mismatch - (mismatch % 4), mismatch - (mismatch % 4) + 4),
              box,
              left,
              top,
            },
      ).toBeNull();
      expect(errors).toEqual([]);
    } finally {
      await context.close();
    }
  });
}
