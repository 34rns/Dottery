import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Browser, expect as browserExpect, chromium } from "@playwright/test";
import { createServer, type ViteDevServer } from "vite";
import { afterAll, beforeAll, expect, test, vi } from "vitest";

vi.setConfig({ testTimeout: 20_000 });

const fixture = `
import React,{StrictMode,useSyncExternalStore} from 'react';
import {createRoot} from 'react-dom/client';
import {createProject,serializeProject} from '@dottery/core';
import {BackendGate} from '/src/document/BackendGate.tsx';
import '/src/App.css';
const root=createRoot(document.getElementById('root'));
let stores=[], closes=0, created=0, sends=0, sockets=[], fetches=0, release, failure=false, hold=false, holdSocket=false, socketReleases=[], projects=[], badCreate=false, badList=false;
let snapshot={type:'snapshot',projectId:'shared',revision:0,snapshot:serializeProject(createProject({id:'shared',name:'Shared project'})),history:{undoCount:0,redoCount:0}};
window.fetch=async(url,init={})=>{
 fetches++;
 if(failure)throw new TypeError('Daemon unavailable');
 if(hold)await new Promise(resolve=>release=resolve);
 if(init.method==='POST'){created++;const text=JSON.parse(init.body).snapshot;snapshot={...snapshot,projectId:badCreate?'other':JSON.parse(text).id,snapshot:text};return new Response(JSON.stringify(snapshot));}
 return new Response(badList?'not-json':JSON.stringify({projects}));
};
window.WebSocket=class {
 readyState=1; onmessage=null; onclose=null;
 constructor(){sockets.push(this);const deliver=()=>this.onmessage?.({data:JSON.stringify(snapshot)});if(holdSocket)socketReleases.push(deliver);else queueMicrotask(deliver);}
 send(){sends++;}
 close(){this.readyState=3;closes++;this.onclose?.();}
};
function Editor({store}){
 const state=useSyncExternalStore(store.subscribe,store.getState);
 if(!stores.includes(store))stores.push(store);
 return React.createElement('main',null,React.createElement('h1',null,state.project.name),React.createElement('p',{role:'status'},state.mode+' '+state.status),React.createElement('button',{onClick:()=>store.execute({type:'Batch',params:{commands:[]}},'Empty batch')},'Edit'));
}
window.fixture={
 start:(options={})=>root.render(React.createElement(StrictMode,null,React.createElement(BackendGate,options,store=>React.createElement(Editor,{store})))),
 recovered:()=>root.render(React.createElement(StrictMode,null,React.createElement(BackendGate,{project:createProject({id:'recovered',name:'Recovered project'})},store=>React.createElement(Editor,{store})))),
 failure:value=>failure=value, hold:value=>hold=value, release:()=>release?.(), stop:()=>root.unmount(),
 holdSocket:()=>holdSocket=true,releaseSockets:()=>{holdSocket=false;for(const release of socketReleases)release();socketReleases=[];},
 list:value=>projects=value,badCreate:value=>badCreate=value,badList:value=>badList=value,
 counts:()=>({created,sends,closes,fetches,stores:stores.length,sockets:sockets.length}),
};
`;

let server: ViteDevServer, browser: Browser, url: string;
beforeAll(async () => {
  server = await createServer({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    configFile: fileURLToPath(new URL("../../vite.config.ts", import.meta.url)),
    cacheDir: join(tmpdir(), "opencode", `dottery-p17-backend-vite-${process.pid}`),
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, strictPort: false },
    plugins: [
      {
        name: "isolated-p17-backend",
        resolveId(id) {
          if (id === "p17-backend-fixture") return "\0p17-backend-fixture.js";
        },
        load(id) {
          if (id === "\0p17-backend-fixture.js") return fixture;
        },
        configureServer(instance) {
          instance.middlewares.use((request, response, next) => {
            if (request.url !== "/__p17-backend.html") return next();
            void instance
              .transformIndexHtml(
                request.url,
                '<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/@id/p17-backend-fixture"></script></body></html>',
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
  if (!address || typeof address === "string") throw new Error("Expected ephemeral address");
  url = `http://127.0.0.1:${address.port}/__p17-backend.html`;
  browser = await chromium.launch({ headless: true });
}, 30_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function open(width = 1024) {
  const context = await browser.newContext({ viewport: { width, height: 720 } });
  const page = await context.newPage();
  const errors: string[] = [];
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction("!!window.fixture");
  return { context, page, errors };
}

test("provided recovery stays standalone, ready and editable through StrictMode", async () => {
  const { context, page, errors } = await open();
  try {
    await page.evaluate("window.fixture.recovered()");
    await browserExpect(page.getByRole("heading", { name: "Recovered project" })).toBeVisible();
    await browserExpect(page.getByRole("status")).toHaveText("standalone ready");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    expect(await page.evaluate("window.fixture.counts().fetches")).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("listed project selection connects explicitly and desktop controls stay native", async () => {
  const { context, page, errors } = await open();
  try {
    await page.evaluate(
      "window.fixture.list([{id:'shared',name:'Shared project',revision:0}]);window.fixture.start()",
    );
    const choice = page.getByRole("button", { name: "Shared project Revision 0", exact: true });
    await browserExpect(choice).toBeFocused();
    await page.screenshot({ path: join(tmpdir(), "opencode", "p17-backend-desktop.png") });
    await choice.click();
    await browserExpect(
      page.getByRole("heading", { name: "Shared project", exact: true }),
    ).toBeVisible();
    await browserExpect(page.getByRole("status")).toHaveText("daemon ready");
    expect(await page.evaluate("window.fixture.counts().created")).toBe(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("failed shared creation stays in the chooser with focused error and explicit offline action", async () => {
  const { context, page, errors } = await open(375);
  try {
    await page.evaluate("window.fixture.badCreate(true);window.fixture.start()");
    await page.getByRole("button", { name: "New shared project", exact: true }).click();
    await browserExpect(page.getByRole("alert")).toContainText("project ID");
    await browserExpect(page.getByRole("alert")).toBeFocused();
    expect(await page.evaluate("window.fixture.counts().sockets")).toBe(0);
    await page.getByRole("button", { name: "Work offline", exact: true }).click();
    await browserExpect(page.getByRole("status")).toHaveText("standalone ready");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("an available default daemon with an invalid reply stays visible instead of opening a local copy", async () => {
  const { context, page, errors } = await open();
  try {
    await page.evaluate("window.fixture.badList(true);window.fixture.start()");
    await browserExpect(page.getByRole("alert")).toBeVisible();
    await browserExpect(page.getByRole("button", { name: "Retry connection" })).toBeVisible();
    await browserExpect(page.getByRole("heading", { name: "Lantern study" })).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("explicit shared creation happens once and chosen store survives StrictMode", async () => {
  const { context, page, errors } = await open(375);
  try {
    await page.evaluate("window.fixture.start()");
    await browserExpect(page.getByText("No shared projects yet.", { exact: true })).toBeVisible();
    const create = page.getByRole("button", { name: "New shared project", exact: true });
    await browserExpect(create).toBeFocused();
    const bounds = await create.boundingBox();
    expect((bounds?.x ?? 375) + (bounds?.width ?? 1)).toBeLessThanOrEqual(375);
    await page.screenshot({ path: join(tmpdir(), "opencode", "p17-backend-375.png") });
    await create.dblclick();
    await browserExpect(
      page.getByRole("heading", { name: "Lantern study", exact: true }),
    ).toBeVisible();
    await browserExpect(page.getByRole("status")).toHaveText("daemon ready");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    expect(await page.evaluate("window.fixture.counts().created")).toBe(1);
    expect(await page.evaluate("window.fixture.counts().sends")).toBe(1);
    await page.evaluate("window.fixture.stop()");
    await page.evaluate("new Promise(resolve=>queueMicrotask(resolve))");
    expect(await page.evaluate("window.fixture.counts().closes")).toBe(1);
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("unmount promptly closes a connection still waiting for its first snapshot", async () => {
  const { context, page, errors } = await open();
  try {
    await page.evaluate(
      "window.fixture.holdSocket();window.fixture.start({daemonUrl:'http://127.0.0.1:7433',projectId:'shared'})",
    );
    await browserExpect
      .poll(async () => page.evaluate("window.fixture.counts().sockets"))
      .toBeGreaterThan(0);
    await page.evaluate("window.fixture.stop()");
    const counts = (await page.evaluate("window.fixture.counts()")) as {
      sockets: number;
      closes: number;
    };
    expect(counts.closes).toBe(counts.sockets);
    await page.evaluate("window.fixture.releaseSockets()");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});

test("default unavailability starts the demo; explicit unavailability stays visible", async () => {
  const { context, page, errors } = await open();
  try {
    await page.evaluate(
      "window.fixture.failure(true);window.fixture.start({daemonUrl:'http://127.0.0.1:7433'})",
    );
    await browserExpect(page.getByRole("alert")).toContainText("Daemon unavailable");
    await browserExpect(page.getByRole("button", { name: "Retry connection" })).toBeVisible();
    await page.getByRole("button", { name: "Work offline", exact: true }).click();
    await browserExpect(page.getByRole("heading", { name: "Lantern study" })).toBeVisible();
    await browserExpect(page.getByRole("status")).toHaveText("standalone ready");
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
  const next = await open();
  try {
    await next.page.evaluate("window.fixture.failure(true);window.fixture.start()");
    await browserExpect(next.page.getByRole("heading", { name: "Lantern study" })).toBeVisible();
    expect(next.errors).toEqual([]);
  } finally {
    await next.context.close();
  }
});

test("late probing cannot replace a provided project and invalid explicit URL offers offline", async () => {
  const { context, page, errors } = await open();
  try {
    await page.evaluate("window.fixture.hold(true);window.fixture.start()");
    await browserExpect(page.getByRole("status")).toContainText("Checking");
    await page.evaluate("window.fixture.recovered();window.fixture.release()");
    await browserExpect(page.getByRole("heading", { name: "Recovered project" })).toBeVisible();
    await page.evaluate("window.fixture.start({daemonUrl:'http://127.0.0.1:7433/path'})");
    await browserExpect(page.getByRole("alert")).toContainText("base URL");
    await browserExpect(page.getByRole("button", { name: "Work offline" })).toBeVisible();
    expect(errors).toEqual([]);
  } finally {
    await context.close();
  }
});
