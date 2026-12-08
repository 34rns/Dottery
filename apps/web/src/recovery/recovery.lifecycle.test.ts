import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, expect as browserExpect, chromium, type Page } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

vi.setConfig({ testTimeout: 20_000 });

const fixture = `
import React, { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createCel, createFrame, createLayer, createLinkedCel, createPalette, createProject, createRgbaBuffer, createSprite, serializeProject } from '@dottery/core';
import { History } from '@dottery/core/commands';
import { encodeNative, decodeNative } from '@dottery/core/formats';
import * as storage from '/src/recovery/storage.ts';
import { RecoveryGate } from '/src/recovery/RecoveryGate.tsx';
import { useRecoveryAutosave } from '/src/recovery/useRecoveryAutosave.ts';
import { encodeRecoveryRecord } from '/src/recovery/codec.ts';
import '/src/App.css';
function makeProject() {
 const cel=createCel({layerId:'ink',frameIndex:0,buffer:createRgbaBuffer(2,1,new Uint8ClampedArray([12,23,34,0,255,128,1,127]))});
 return createProject({id:'project',name:'Recover me α',palettes:[createPalette({id:'palette'})],sprites:[createSprite({id:'sprite',width:2,height:1,paletteId:'palette',layers:[createLayer({id:'ink'})],frames:[createFrame({index:0}),createFrame({index:1})],cels:[cel,createLinkedCel(cel,{layerId:'ink',frameIndex:1,x:-1,y:2})]})]});
}
let root=createRoot(document.getElementById('root')), action, interval, workerCount=0, activeWorkers=0, held=[], hold=false;
const NativeWorker=window.Worker, nativePut=IDBObjectStore.prototype.put, nativeOpen=IDBFactory.prototype.open;
window.Worker=class extends NativeWorker {
 constructor(...args){super(...args);workerCount++;activeWorkers++;this.alive=true;}
 postMessage(...args){if(hold)held.push(()=>super.postMessage(...args));else super.postMessage(...args);}
 terminate(){if(this.alive){this.alive=false;activeWorkers--;}super.terminate();}
};
let openHeld=[], holdReads=false;
IDBFactory.prototype.open=function(...args){
 const request=nativeOpen.apply(this,args);
 if(holdReads)Object.defineProperty(request,'onsuccess',{set(fn){request.addEventListener('success',event=>openHeld.push(()=>fn.call(request,event)));}});
 return request;
};
function Editor({initial,seconds}) {
 const [project]=useState(()=>initial??makeProject()),[history]=useState(()=>new History(project)),[revision,setRevision]=useState(0),[secondsNow,setSeconds]=useState(seconds),[error,setError]=useState('');
 interval=setSeconds;
 action=()=>{history.execute({type:'SetPixels',params:{target:{spriteId:'sprite',layerId:'ink',frameIndex:0},pixels:[{x:1,y:0,color:{r:1,g:2,b:revision+3,a:255}}]}});setRevision(old=>old+1);};
 useRecoveryAutosave({project,revision,intervalSeconds:secondsNow,onError:setError});
 window.editorState=()=>({snapshot:serializeProject(project),undo:history.undoCount,revision});
 return React.createElement('main',null,React.createElement('h1',null,'Editor'),React.createElement('button',{onClick:action},'Edit pixel'),React.createElement('p',{role:'status'},'Revision '+revision),error&&React.createElement('p',{role:'alert'},error));
}
async function raw(value) {
 const request=indexedDB.open(storage.RECOVERY_DB_NAME,1);
 const db=await new Promise((resolve,reject)=>{request.onupgradeneeded=()=>request.result.createObjectStore(storage.RECOVERY_STORE);request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);});
 await new Promise((resolve,reject)=>{const tx=db.transaction(storage.RECOVERY_STORE,'readwrite');tx.objectStore(storage.RECOVERY_STORE).put(value,storage.RECOVERY_KEY);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});db.close();
}
window.fixture={
 start:(seconds=10,gate=true)=>root.render(React.createElement(StrictMode,null,gate?React.createElement(RecoveryGate,null,project=>React.createElement(Editor,{initial:project,seconds})):React.createElement(Editor,{seconds}))),
 stop:()=>root.unmount(), edit:()=>action(), interval:value=>interval(value),
 seed:async(id='old')=>{const bytes=encodeNative(makeProject());await raw({version:1,id,savedAt:1797120000000,revision:7,file:new Blob([bytes])});return [...bytes];},
 raw, read:async()=>{const record=await storage.readRecoveryRecord();return record?{...record,file:[...new Uint8Array(await record.file.arrayBuffer())]}:null;},
 roundtrip:async()=>{const bytes=encodeNative(makeProject());await storage.writeRecoveryRecord({version:1,id:'first',savedAt:1797120000000,revision:7,file:new Blob([bytes])},undefined);const record=await storage.readRecoveryRecord();return record?{revision:record.revision,snapshot:serializeProject(decodeNative(new Uint8Array(await record.file.arrayBuffer())))}:null;},
 decoded:async()=>{const record=await storage.readRecoveryRecord();return record?serializeProject(decodeNative(new Uint8Array(await record.file.arrayBuffer()))):null;},
 badEncode:async()=>{const project=makeProject();try{await encodeRecoveryRecord({...project,sprites:[{...project.sprites[0],width:1.5}]},1);return 'accepted';}catch(error){return error.message;}},
 cancelWrite:async()=>{const current=await storage.readRecoveryRecord(),controller=new AbortController();IDBObjectStore.prototype.put=function(...args){const result=nativePut.apply(this,args);controller.abort();return result;};try{await storage.writeRecoveryRecord({...current,id:'canceled'},'old',controller.signal);return 'committed';}catch(error){return error.name;}finally{IDBObjectStore.prototype.put=nativePut;}},
 cas:async()=>{const current=await storage.readRecoveryRecord();await storage.writeRecoveryRecord({...current,id:'new'},'old');try{await storage.discardRecoveryRecord('old');return 'discarded';}catch(error){return error.message;}},
 quota:()=>{IDBObjectStore.prototype.put=function(){throw new DOMException('Quota denied','QuotaExceededError');};},
 abortWrite:()=>{IDBObjectStore.prototype.put=function(...args){const result=nativePut.apply(this,args);this.transaction.abort();return result;};},
 restorePut:()=>{IDBObjectStore.prototype.put=nativePut;},
 deny:()=>Object.defineProperty(window,'indexedDB',{configurable:true,get:()=>{throw new DOMException('Storage denied','SecurityError');}}),
 hold:()=>{hold=true;}, release:()=>{hold=false;const jobs=held;held=[];for(const job of jobs)job();}, workers:()=>workerCount, activeWorkers:()=>activeWorkers,
 holdRead:()=>{holdReads=true;}, releaseRead:()=>{holdReads=false;const jobs=openHeld;openHeld=[];for(const job of jobs)job();}, pendingRead:()=>openHeld.length,
 state:()=>window.editorState(),
};
`;

let server: ViteDevServer, browser: Browser, url: string;
let browserErrors: string[] = [];
afterEach(() => {
  expect(browserErrors).toEqual([]);
  browserErrors = [];
});
beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
    cacheDir: join(tmpdir(), "opencode", `dottery-p16-recovery-vite-${process.pid}`),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    plugins: [
      {
        name: "isolated-p16-recovery",
        resolveId(id) {
          if (id === "p16-recovery-fixture") return "\0p16-recovery-fixture.js";
        },
        load(id) {
          if (id === "\0p16-recovery-fixture.js") return fixture;
        },
        configureServer(instance) {
          instance.middlewares.use((request, response, next) => {
            if (request.url !== "/__p16-recovery.html") return next();
            void instance
              .transformIndexHtml(
                request.url,
                '<html><body><div id="root"></div><script type="module" src="/@id/p16-recovery-fixture"></script></body></html>',
              )
              .then((html) => {
                response.setHeader("Content-Type", "text/html");
                response.end(html);
              });
          });
        },
      },
    ],
  });
  await server.listen();
  const address = server.httpServer?.address();
  if (!address || typeof address === "string") throw new Error("Expected ephemeral server address");
  url = `http://127.0.0.1:${address.port}/__p16-recovery.html`;
  browser = await chromium.launch({ headless: true });
}, 30_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function open(width = 1024) {
  const context = await browser.newContext({ viewport: { width, height: 720 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  page.setDefaultTimeout(5_000);
  await page.goto(url);
  await page.waitForFunction("!!window.fixture");
  return { context, page };
}
function call<T = unknown>(page: Page, code: string): Promise<T> {
  return page.evaluate(`window.fixture.${code}`);
}
const editor = (page: Page) => page.getByRole("heading", { name: "Editor", exact: true });
const dialog = (page: Page) => page.getByRole("dialog", { name: "Recover your project" });
async function tick(page: Page) {
  await page.clock.runFor(10_001);
}

test("actual IndexedDB stores the versioned native Blob and restores exact hidden pixels and links", async () => {
  const { context, page } = await open();
  try {
    const result = await call<{ revision: number; snapshot: string } | null>(page, "roundtrip()");
    expect(result).not.toBeNull();
    expect(result?.revision).toBe(7);
    const snapshot = JSON.parse(result?.snapshot ?? "{}");
    expect(snapshot.name).toBe("Recover me α");
    expect(snapshot.sprites[0].cels[1].linkedTo).toEqual({ layerId: "ink", frameIndex: 0 });
    expect([...Buffer.from(snapshot.sprites[0].cels[0].buffer.data, "base64")]).toEqual([
      12, 23, 34, 0, 255, 128, 1, 127,
    ]);
    await page.reload();
    await page.waitForFunction("!!window.fixture");
    await call(page, "start()");
    await browserExpect(dialog(page)).toBeVisible();
    await browserExpect(editor(page)).toHaveCount(0);
    if (process.env.DOTTERY_RECOVERY_SCREENSHOT)
      await page.screenshot({ path: join(tmpdir(), "opencode", "p16-recovery-desktop.png") });
    await page.getByRole("button", { name: "Restore project", exact: true }).click();
    await browserExpect(editor(page)).toBeVisible();
    const restored = await call<{ snapshot: string; undo: number }>(page, "state()");
    expect(restored.snapshot).toBe(result?.snapshot);
    expect(restored.undo).toBe(0);
  } finally {
    await context.close();
  }
});

test("the gate awaits actual IndexedDB reads before mounting even an empty editor", async () => {
  const { context, page } = await open();
  try {
    await call(page, "holdRead()");
    await call(page, "start()");
    await expect.poll(() => call<number>(page, "pendingRead()")).toBeGreaterThan(0);
    await browserExpect(editor(page)).toHaveCount(0);
    await call(page, "releaseRead()");
    await browserExpect(editor(page)).toBeVisible();
  } finally {
    await context.close();
  }
});

test("dirty committed revisions save periodically in workers, idle revisions and interval zero do no work", async () => {
  const { context, page } = await open();
  try {
    await page.clock.install();
    await call(page, "start()");
    await browserExpect(editor(page)).toBeVisible();
    await tick(page);
    expect(await call(page, "read()")).toBeNull();
    await call(page, "edit()");
    await call(page, "edit()");
    expect(await call(page, "workers()")).toBe(0);
    await tick(page);
    await expect
      .poll(() =>
        call<{ revision: number } | null>(page, "read()").then((record) => record?.revision),
      )
      .toBe(2);
    const snapshot = JSON.parse(await call<string>(page, "decoded()"));
    expect([...Buffer.from(snapshot.sprites[0].cels[0].buffer.data, "base64")]).toEqual([
      12, 23, 34, 0, 1, 2, 4, 255,
    ]);
    const count = await call(page, "workers()");
    await tick(page);
    expect(await call(page, "workers()")).toBe(count);
    await call(page, "interval(0)");
    await call(page, "edit()");
    await tick(page);
    expect((await call<{ revision: number }>(page, "read()")).revision).toBe(2);
    await call(page, "interval(10)");
    await tick(page);
    await expect
      .poll(() => call<{ revision: number }>(page, "read()").then((record) => record.revision))
      .toBe(3);
  } finally {
    await context.close();
  }
});

test("unanswered startup records survive a standalone hook and a fresh empty editor", async () => {
  const { context, page } = await open();
  try {
    await call(page, "seed()");
    await page.clock.install();
    await call(page, "start(10,false)");
    await browserExpect(editor(page)).toBeVisible();
    await tick(page);
    expect((await call<{ id: string }>(page, "read()")).id).toBe("old");
    await call(page, "edit()");
    await tick(page);
    await browserExpect(page.getByRole("alert")).toContainText(/changed|unanswered/i);
    expect((await call<{ id: string }>(page, "read()")).id).toBe("old");
  } finally {
    await context.close();
  }
});

test.each(["quota", "abortWrite"])(
  "%s write failure retains the last native file and the next interval can retry",
  async (failure) => {
    const { context, page } = await open();
    try {
      const old = await call<number[]>(page, "seed()");
      await page.clock.install();
      await call(page, "start()");
      await page.getByRole("button", { name: "Restore project", exact: true }).click();
      await browserExpect(editor(page)).toBeVisible();
      await call(page, `${failure}()`);
      await call(page, "edit()");
      await tick(page);
      await browserExpect(page.getByRole("alert")).toContainText(/recovery/i);
      expect((await call<{ file: number[] }>(page, "read()")).file).toEqual(old);
      await call(page, "restorePut()");
      await tick(page);
      await expect
        .poll(() => call<{ revision: number }>(page, "read()").then((record) => record.revision))
        .toBe(1);
    } finally {
      await context.close();
    }
  },
);

test.each(["edit()", "interval(0)", "stop()"])(
  "%s cancels pending worker completion before it can persist stale bytes",
  async (cancel) => {
    const { context, page } = await open();
    try {
      await page.clock.install();
      await call(page, "start()");
      await browserExpect(editor(page)).toBeVisible();
      await call(page, "hold()");
      await call(page, "edit()");
      await tick(page);
      expect(await call<number>(page, "workers()")).toBe(1);
      await call(page, cancel);
      await call(page, "release()");
      await expect.poll(() => call<number>(page, "activeWorkers()")).toBe(0);
      // An IndexedDB read also yields to any erroneously released encoder message.
      expect(await call(page, "read()")).toBeNull();
      expect(await call(page, "read()")).toBeNull();
      if (cancel === "edit()") {
        await tick(page);
        await expect
          .poll(() =>
            call<{ revision: number } | null>(page, "read()").then((record) => record?.revision),
          )
          .toBe(2);
      }
    } finally {
      await context.close();
    }
  },
);

test("atomic compare-and-write prevents another session and a stale discard from deleting newer recovery", async () => {
  const { context, page } = await open();
  try {
    await call(page, "seed()");
    expect(await call<string>(page, "cas()")).toMatch(/changed|unanswered/i);
    expect((await call<{ id: string }>(page, "read()")).id).toBe("new");
    await call(page, "start()");
    await browserExpect(dialog(page)).toBeVisible();
    await call(page, "seed('latest')");
    await page.getByRole("button", { name: "Discard recovery", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toContainText(/changed|unanswered/i);
    await browserExpect(editor(page)).toHaveCount(0);
    expect((await call<{ id: string }>(page, "read()")).id).toBe("latest");
    await page.getByRole("button", { name: "Retry recovery", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toHaveCount(0);
    await page.getByRole("button", { name: "Restore project", exact: true }).click();
    await browserExpect(editor(page)).toBeVisible();
  } finally {
    await context.close();
  }
});

test("worker format validation and cancellation after put retain the previous committed native bytes", async () => {
  const { context, page } = await open();
  try {
    const original = await call<number[]>(page, "seed()");
    expect(await call<string>(page, "badEncode()")).not.toBe("accepted");
    expect(await call<number>(page, "workers()")).toBe(1);
    expect((await call<{ file: number[] }>(page, "read()")).file).toEqual(original);
    expect(await call<string>(page, "cancelWrite()")).toBe("AbortError");
    expect((await call<{ file: number[] }>(page, "read()")).file).toEqual(original);
  } finally {
    await context.close();
  }
});

test.each([
  "{version:2}",
  "{version:1,id:'bad',savedAt:1797120000000,revision:1,file:new Blob([new Uint8Array([1,2,3])])}",
])(
  "corrupt or future records show an actionable error and remain until discarded: %s",
  async (value) => {
    const { context, page } = await open(375);
    try {
      await call(page, `raw(${value})`);
      await call(page, "start()");
      await browserExpect(page.getByRole("alert")).toContainText(/recovery|native/i);
      await browserExpect(editor(page)).toHaveCount(0);
      await page.getByRole("button", { name: "Discard recovery", exact: true }).click();
      await browserExpect(editor(page)).toBeVisible();
      expect(await call(page, "read()")).toBeNull();
    } finally {
      await context.close();
    }
  },
);

test("denied IndexedDB reads require an explicit decision and keep autosave disabled when continuing", async () => {
  const { context, page } = await open();
  try {
    await call(page, "deny()");
    await page.clock.install();
    await call(page, "start()");
    await browserExpect(page.getByRole("alert")).toContainText(
      /recovery.*(read|storage)|read.*recovery/i,
    );
    await browserExpect(editor(page)).toHaveCount(0);
    await page.getByRole("button", { name: "Continue without recovery", exact: true }).click();
    await browserExpect(editor(page)).toBeVisible();
    await call(page, "edit()");
    await tick(page);
    expect(await call(page, "workers()")).toBe(0);
  } finally {
    await context.close();
  }
});

test("native modal focuses Restore, traps focus and preserves recovery on Escape at 375px; explicit discard starts fresh", async () => {
  const { context, page } = await open(375);
  try {
    await call(page, "seed()");
    await call(page, "start()");
    await browserExpect(dialog(page)).toBeVisible();
    await browserExpect(
      page.getByRole("button", { name: "Restore project", exact: true }),
    ).toBeFocused();
    await page.keyboard.press("Escape");
    await browserExpect(dialog(page)).toBeVisible();
    expect((await call<{ id: string }>(page, "read()")).id).toBe("old");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => !!document.activeElement?.closest("dialog"))).toBe(true);
    const bounds = await dialog(page).boundingBox();
    expect(bounds?.x).toBeGreaterThanOrEqual(0);
    expect((bounds?.x ?? 0) + (bounds?.width ?? 0)).toBeLessThanOrEqual(375);
    expect(
      await dialog(page).evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    if (process.env.DOTTERY_RECOVERY_SCREENSHOT)
      await page.screenshot({ path: join(tmpdir(), "opencode", "p16-recovery-375.png") });
    await page.getByRole("button", { name: "Discard recovery", exact: true }).click();
    await browserExpect(editor(page)).toBeVisible();
    expect(await call(page, "read()")).toBeNull();
    expect((await call<{ undo: number }>(page, "state()")).undo).toBe(0);
  } finally {
    await context.close();
  }
});
