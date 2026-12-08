import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import { createServer } from "vite";
import { expect, test } from "vitest";

const fixture = `
import React, { act, startTransition, StrictMode, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { useWatchPlayback } from '/src/watch/useWatchPlayback.ts';

async function perform(action) {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  try { return await act(action); } finally { globalThis.IS_REACT_ACT_ENVIRONMENT = false; }
}
let now = 0, requestId = 0, stale, api, update, input;
const pending = new Map();
window.requestAnimationFrame = callback => { pending.set(++requestId, callback); return requestId; };
window.cancelAnimationFrame = id => pending.delete(id);
Object.defineProperty(performance, 'now', { value: () => now });
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let reducedMotion = motion.matches;
motion.addEventListener('change', event => { reducedMotion = event.matches; });

function image(color) {
  return { width: 3, height: 1, data: new Uint8ClampedArray([...color, ...color, ...color]) };
}
function Fixture() {
  [input, update] = useState({
    spriteId: 'sprite', frameIndex: 0, revision: 0, image: image([0,0,0,0]),
    ready: true, origin: 'user', speed: 'normal', pixelsPerSecond: 10,
  });
  api = useWatchPlayback(input);
  return null;
}
const root = createRoot(document.getElementById('root'));
await perform(() => root.render(React.createElement(StrictMode, null, React.createElement(Fixture))));
function edit(revision, color, fromAI = true) {
  update(old => ({
    ...old, revision, image: image(color), origin: fromAI ? 'ai:brush' : 'user',
    hint: fromAI ? { mode: true, kind: 'line', label: 'Draw line', points: [{x:0,y:0},{x:2,y:0}] } : undefined,
  }));
}
function tick(time) {
  now = time;
  const callbacks = [...pending.values()];
  stale = callbacks[0];
  pending.clear();
  for (const callback of callbacks) callback(time);
}
window.watchTest = {
  edit: (...args) => perform(() => edit(...args)),
  tick: time => perform(() => tick(time)),
  finishAndEdit: (time, ...args) => {
    startTransition(() => tick(time));
    flushSync(() => edit(...args));
  },
  staleTick: time => perform(() => stale?.(time)),
  togglePause: () => perform(() => api.togglePause()),
  step: () => perform(() => api.step()),
  unmount: () => perform(() => root.unmount()),
  state: () => ({
    active: api.active, paused: api.paused, requests: pending.size, reducedMotion,
    pixels: [...(api.image ?? input.image).data], cursor: api.cursor?.revision,
  }),
};
`;

test("StrictMode hook owns one RAF, resumes without jumping, and cancels on manual or reduced-motion changes", async () => {
  const server = await createServer({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    plugins: [
      {
        name: "watch-hook-fixture",
        resolveId(id) {
          if (id === "watch-hook-fixture") return "\0watch-hook-fixture.js";
        },
        load(id) {
          if (id === "\0watch-hook-fixture.js") return fixture;
        },
        configureServer(instance) {
          instance.middlewares.use((request, response, next) => {
            if (request.url !== "/__watch-hook.html") return next();
            response.setHeader("Content-Type", "text/html");
            response.end(
              '<div id="root"></div><script type="module" src="/@id/watch-hook-fixture"></script>',
            );
          });
        },
      },
    ],
  });
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  try {
    await server.listen();
    const address = server.httpServer?.address();
    if (!address || typeof address === "string") throw new Error("Expected a fixture port");
    browser = await chromium.launch();
    const page = await browser.newPage({ reducedMotion: "no-preference" });
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${address.port}/__watch-hook.html`);
    await page.waitForFunction("window.watchTest !== undefined", undefined, {
      polling: 20,
      timeout: 5000,
    });
    const call = (expression: string) => page.evaluate(`window.watchTest.${expression}`);
    const state = () => call("state()");
    await call("edit(1, [221,5,34,255])");
    expect(await state()).toMatchObject({ active: true, requests: 1, cursor: 1 });
    await call("tick(100)");
    expect(await state()).toMatchObject({ pixels: [221, 5, 34, 255, 0, 0, 0, 0, 0, 0, 0, 0] });
    await call("togglePause()");
    await call("staleTick(2000)");
    expect(await state()).toMatchObject({ active: true, paused: true, requests: 0 });
    await call("step()");
    expect(await state()).toMatchObject({ pixels: [221, 5, 34, 255, 221, 5, 34, 255, 0, 0, 0, 0] });
    await call("togglePause()");
    await call("tick(199)");
    expect(await state()).toMatchObject({ active: true, requests: 1 });
    await call("edit(2, [7,187,44,128], false)");
    await call("staleTick(2000)");
    expect(await state()).toMatchObject({
      active: false,
      requests: 0,
      pixels: [7, 187, 44, 128, 7, 187, 44, 128, 7, 187, 44, 128],
    });

    await call("edit(3, [13,29,71,0])");
    expect(await state()).toMatchObject({ active: true, requests: 1 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect.poll(state).toMatchObject({
      active: false,
      requests: 0,
      pixels: [13, 29, 71, 0, 13, 29, 71, 0, 13, 29, 71, 0],
    });
    await call("edit(4, [21,54,66,255])");
    expect(await state()).toMatchObject({ active: false, requests: 0 });
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await expect.poll(state).toMatchObject({ reducedMotion: false });
    await call("edit(5, [70,80,90,255])");
    expect(await state()).toMatchObject({ active: true, requests: 1 });
    await call("finishAndEdit(500, 6, [250,40,90,255])");
    expect(await state()).toMatchObject({ active: true, requests: 1, cursor: 6 });
    await call("tick(600)");
    expect(await state()).toMatchObject({
      pixels: [250, 40, 90, 255, 70, 80, 90, 255, 70, 80, 90, 255],
    });
    await call("unmount()");
    await call("staleTick(2000)");
    expect(await state()).toMatchObject({ requests: 0 });
    expect(errors).toEqual([]);
  } finally {
    await browser?.close();
    await server.close();
  }
}, 30_000);
