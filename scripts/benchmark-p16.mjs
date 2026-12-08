import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run: node scripts/benchmark-p16.mjs. Uses the installed Vite TS loader; no install/build needed.
const root = fileURLToPath(new URL("../", import.meta.url));
const require = createRequire(new URL("../apps/web/package.json", import.meta.url));
const { createServer } = await import(pathToFileURL(require.resolve("vite")).href);
const cacheDir = await mkdtemp(join(os.tmpdir(), "opencode", "dottery-p16-"));
const server = await createServer({
  root: `${root}/apps/web`,
  cacheDir,
  server: { middlewareMode: true },
  appType: "custom",
});
try {
  const core = await server.ssrLoadModule("@dottery/core");
  const { History } = await server.ssrLoadModule("@dottery/core/commands");
  const { createDrawingTool } = await server.ssrLoadModule("/src/tools/drawing.ts");
  const { EditorCompositor } = await server.ssrLoadModule("/src/canvas/composite.ts");
  const color = { r: 73, g: 113, b: 157, a: 255 };
  const sample = (x, y) => ({
    x,
    y,
    button: 0,
    pressure: 0.5,
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
  });
  const stats = (values) => {
    const sorted = [...values].sort((a, b) => a - b);
    return {
      count: sorted.length,
      medianMs: +(
        (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) /
        2
      ).toFixed(3),
      p95Ms: +sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(3),
    };
  };
  function fixture(side, linked) {
    const palette = core.createPalette();
    const count = side === 512 ? 1 : 100;
    const layers = Array.from({ length: count }, (_, i) => core.createLayer({ id: `layer-${i}` }));
    const owner = core.createCel({
      layerId: "layer-0",
      frameIndex: 0,
      buffer: core.createRgbaBuffer(side === 512 ? 512 : 64, side === 512 ? 512 : 64),
    });
    const frames = Array.from({ length: count }, (_, index) => core.createFrame({ index }));
    const cels = [owner];
    for (let i = 1; i < count; i++)
      cels.push(
        linked
          ? core.createLinkedCel(owner, { layerId: `layer-${i}`, frameIndex: i })
          : core.createCel({
              layerId: `layer-${i}`,
              frameIndex: i,
              buffer: core.createRgbaBuffer(64, 64),
            }),
      );
    if (linked)
      cels.push(core.createLinkedCel(owner, { layerId: "layer-1", frameIndex: 0, x: 128 }));
    const sprite = core.createSprite({
      id: "benchmark",
      width: side,
      height: side,
      paletteId: palette.id,
      layers,
      frames,
      cels,
    });
    return core.createProject({ palettes: [palette], sprites: [sprite] });
  }
  const results = [];
  for (const [side, linked] of [
    [512, false],
    [2048, false],
    [2048, true],
  ]) {
    const project = fixture(side, linked);
    const sprite = project.sprites[0];
    const history = new History(project);
    const compositor = new EditorCompositor();
    const started = performance.now();
    compositor.render(project, sprite.id, 0);
    const initialCompositeMs = performance.now() - started;
    const begin = [],
      previews = [],
      commits = [];
    const expected = new Uint8ClampedArray(side * side * 4);
    for (let pass = -3; pass < 12; pass++) {
      let committed;
      const tool = createDrawingTool({
        project,
        target: { spriteId: sprite.id, layerId: "layer-0", frameIndex: 0 },
        getSettings: () => ({
          name: "pencil",
          size: 1,
          shape: "square",
          pixelPerfect: false,
          pressure: false,
          filled: false,
          primary: color,
          secondary: color,
        }),
        commit(command) {
          const patch = history.execute(command);
          committed = compositor.render(project, sprite.id, 0, patch).image;
        },
        pick() {
          throw new Error("Unexpected picker");
        },
        error(message) {
          throw new Error(message);
        },
      });
      let at = performance.now();
      assert.equal(tool.onPointerDown(sample(1, 10)), true);
      if (pass >= 0) begin.push(performance.now() - at);
      let preview;
      for (let x = 1; x <= 32; x++) {
        at = performance.now();
        tool.onPointerMove(sample(x, 10));
        preview = tool.drawOverlay();
        if (pass >= 0) previews.push(performance.now() - at);
      }
      at = performance.now();
      tool.onPointerUp(sample(32, 10));
      if (pass >= 0) commits.push(performance.now() - at);
      expected.fill(0);
      for (let x = 1; x <= 32; x++) {
        expected.set([73, 113, 157, 255], (10 * side + x) * 4);
        if (linked) expected.set([73, 113, 157, 255], (10 * side + 128 + x) * 4);
      }
      assert.deepEqual(preview.data, expected);
      assert.deepEqual(committed.data, expected);
      assert.equal(history.undoCount, 1);
      const patch = history.undo();
      const undone = compositor.render(project, sprite.id, 0, patch).image;
      expected.fill(0);
      assert.deepEqual(undone.data, expected);
      tool.cancel();
    }
    const owners = new Set(sprite.cels.map((cel) => cel.buffer.data));
    results.push({
      fixture: `${side}-${linked ? "linked" : "sparse"}`,
      width: side,
      height: side,
      layers: sprite.layers.length,
      frames: sprite.frames.length,
      cels: sprite.cels.length,
      owners: owners.size,
      ownedPixelBytes: [...owners].reduce((sum, bytes) => sum + bytes.byteLength, 0),
      displayImageBytes: expected.byteLength,
      historyRetainedBytes: history.memoryUsageBytes,
      initialCompositeMs: +initialCompositeMs.toFixed(3),
      gestureBegin: stats(begin),
      preview: stats(previews),
      commitAndComposite: stats(commits),
      targetMs: 16.67,
      previewP95MeetsTarget: stats(previews).p95Ms <= 16.67,
      correctness: "literal full RGBA preview/commit/undo bytes asserted; one history entry",
    });
  }
  console.log(
    JSON.stringify(
      {
        runtime: process.version,
        os: `${os.platform()} ${os.release()} ${os.arch()}`,
        cpu: os.cpus()[0]?.model,
        warmupGestures: 3,
        measuredGestures: 12,
        samplesPerGesture: 32,
        scope:
          "Actual createDrawingTool + core commands/History + EditorCompositor. Native Canvas2D upload/paint and physical frame cadence are measured separately by e2e/performance.spec.ts. Timings exclude correctness comparisons and fixture construction; begin includes detached owner copies and full baseline render. Sparse fixtures place one 64x64 cel per frame; linked adds a second placement on frame zero. Not a dense Cartesian allocation or universal FPS guarantee.",
        results,
      },
      null,
      2,
    ),
  );
} finally {
  await server.close();
  await rm(cacheDir, { recursive: true, force: true });
}
