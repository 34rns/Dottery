import {
  type AiReviewState,
  AuditTrail,
  createCel,
  createLayer,
  createPalette,
  createProject,
  createRgbaBuffer,
  createSprite,
  deserializeProject,
  type Project,
  serializeProject,
} from "@dottery/core";
import { History, type Patch } from "@dottery/core/commands";
import { decodeNative, encodeNative } from "@dottery/core/formats";
import { afterEach, describe, expect, test, vi } from "vitest";
import { connectDaemonStore, createStandaloneStore, type DocumentStore } from "./store.js";

const target = { spriteId: "sprite", layerId: "layer", frameIndex: 0 };

function project(name = "Store fixture"): Project {
  return createProject({
    id: "project",
    name,
    createdAt: "2026-12-08T00:00:00.000Z",
    palettes: [createPalette({ id: "palette" })],
    sprites: [
      createSprite({
        id: "sprite",
        width: 2,
        height: 1,
        paletteId: "palette",
        layers: [createLayer({ id: "layer" })],
        cels: [createCel({ layerId: "layer", frameIndex: 0, buffer: createRgbaBuffer(2, 1) })],
      }),
    ],
  });
}

function setPixel(color: number) {
  return {
    type: "SetPixels" as const,
    params: { target, pixels: [{ x: 0, y: 0, color: { r: color, g: 0, b: 0, a: 255 } }] },
  };
}

function historyPatch(snapshot: string, color: number): Patch {
  const copy = deserializeProject(snapshot);
  const history = new History(copy);
  return history.execute(setPixel(color), { label: "Remote pixel" });
}

type FakeMessageHandler = ((event: { data: string }) => void) | null;

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readonly sent: string[] = [];
  readonly url: string;
  readonly offered: readonly string[];
  protocol = "dottery-watch-v1";
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: FakeMessageHandler = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;

  constructor(url: string, offered: readonly string[] = []) {
    this.url = url;
    this.offered = offered;
    FakeWebSocket.instances.push(this);
  }

  send(value: string): void {
    this.sent.push(value);
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }

  receive(message: unknown): void {
    this.onmessage?.({ data: JSON.stringify(message) });
  }

  close(): void {
    this.readyState = 3;
    this.onclose?.();
  }
}

function snapshotMessage(value: Project, revision = 0) {
  return {
    type: "snapshot" as const,
    projectId: value.id,
    revision,
    snapshot: serializeProject(value),
    history: { undoCount: 0, redoCount: 0 },
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  FakeWebSocket.instances = [];
});

describe("standalone DocumentStore", () => {
  test("continues an opened audit across standalone edits and history without modifying Patch1", () => {
    const input = project();
    const original = new AuditTrail(input);
    const first = new History(input).execute(setPixel(17));
    original.append(input, first, {
      revision: 1,
      timestamp: "2026-12-09T12:00:00.000Z",
      origin: "ai:brush",
      label: "Paint the seed",
    });
    const opened = decodeNative(encodeNative({ ...input, audit: original.data }));
    const store = createStandaloneStore(opened);
    try {
      expect(store.getState()).toMatchObject({ revision: 1, history: { undoCount: 0 } });
      expect(store.getState().project).not.toHaveProperty("audit");
      expect(store.getPersistedProject?.(1)?.audit).toEqual(opened.audit);
      store.execute(setPixel(81), "Paint a local pixel", 1);
      store.execute(setPixel(81), "No-change pixel", 2);
      store.execute(
        {
          type: "RenameLayer",
          params: { spriteId: target.spriteId, layerId: target.layerId, name: "Ink" },
        },
        "Rename outline",
        2,
      );
      expect(JSON.stringify(store.getState().lastPatch)).not.toContain('"audit"');
      expect(store.getPersistedProject?.(1)).toBeUndefined();
      store.undo();
      store.undo();
      store.redo();
      expect(store.getState().project).not.toHaveProperty("audit");

      const captured = store.getPersistedProject?.(6);
      if (!captured) throw new Error("Missing persisted standalone revision");
      const restored = new AuditTrail(decodeNative(encodeNative(captured)));
      expect(
        restored.entries.map(({ revision, origin, label }) => [revision, origin, label]),
      ).toEqual([
        [1, "ai:brush", "Paint the seed"],
        [2, "user", "Paint a local pixel"],
        [3, "user", "Rename outline"],
        [4, "user", "Undo"],
        [5, "user", "Undo"],
        [6, "user", "Redo"],
      ]);
      const pixelAt = (revision: number) =>
        restored.projectAt(revision).sprites[0]?.cels[0]?.buffer.data[0];
      expect([0, 1, 2, 3, 4, 5, 6].map(pixelAt)).toEqual([0, 17, 81, 81, 81, 17, 81]);
      expect(restored.projectAt(3).sprites[0]?.layers[0]?.name).toBe("Ink");
      expect(serializeProject(restored.projectAt(6))).toBe(
        serializeProject(store.getState().project),
      );
      expect(opened.audit?.entries).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  test("rejects a command prepared against an earlier revision", () => {
    const store = createStandaloneStore(project());
    store.execute(setPixel(255), "Confirmed", 0);
    const before = serializeProject(store.getState().project);
    expect(() => store.execute(setPixel(100), "Stale edit", 0)).toThrow(/changed/i);
    expect(serializeProject(store.getState().project)).toBe(before);
    expect(store.getState()).toMatchObject({ revision: 1, history: { undoCount: 1 } });
    store.close();
  });

  test("owns a clone, exposes real history, and emits only meaningful changes", () => {
    const source = project();
    const store = createStandaloneStore(source);
    const initial = store.getState();
    const changes: DocumentStore["getState"][] = [];
    const unsubscribe = store.subscribe(() => changes.push(store.getState));

    expect(initial.mode).toBe("standalone");
    expect(initial.status).toBe("ready");
    expect(initial.project).not.toBe(source);
    expect(serializeProject(initial.project)).toBe(serializeProject(source));
    store.execute(setPixel(255), "Paint");
    const edited = store.getState();
    expect(edited.revision).toBe(1);
    expect(edited.history).toMatchObject({ undoCount: 1, undoLabel: "Paint" });
    expect(edited.origin).toBe("user");
    expect(edited.lastPatch?.changes).toHaveLength(1);
    expect(changes).toHaveLength(1);
    expect(store.getState()).toBe(edited);
    expect(source.sprites[0]?.cels[0]?.buffer.data[0]).toBe(0);

    store.execute(setPixel(255), "No-op");
    expect(store.getState()).toBe(edited);
    expect(changes).toHaveLength(1);

    store.undo();
    expect(store.getState().revision).toBe(2);
    expect(store.getState().history).toMatchObject({ undoCount: 0, redoCount: 1 });
    store.redo();
    expect(store.getState().revision).toBe(3);
    expect(store.getState().history).toMatchObject({ undoCount: 1, redoCount: 0 });

    unsubscribe();
    store.close();
  });

  test("reports command failures while preserving the document", () => {
    const store = createStandaloneStore(project());
    const before = serializeProject(store.getState().project);
    expect(() =>
      store.execute(
        {
          type: "SetPixels",
          params: { target: { ...target, layerId: "missing" }, pixels: [] },
        },
        "Invalid",
      ),
    ).toThrow();
    expect(serializeProject(store.getState().project)).toBe(before);
    expect(store.getState().error).toMatch(/invalid|target|layer|pixel/i);
    store.close();
  });

  test("keeps default core history bounds, Batch labels, exact bytes and safe closed behavior", () => {
    const store = createStandaloneStore(project());
    const before = serializeProject(store.getState().project);
    store.execute(
      { type: "Batch", params: { commands: [setPixel(1), setPixel(2)] } },
      "Two pixels",
    );
    expect(store.getState().history).toMatchObject({ undoCount: 1, undoLabel: "Two pixels" });
    store.undo();
    expect(serializeProject(store.getState().project)).toBe(before);
    const unchanged = store.getState();
    store.undo();
    expect(store.getState()).toBe(unchanged);
    store.redo();
    for (let index = 3; index <= 110; index++) store.execute(setPixel(index), "Pixel");
    expect(store.getState().history.undoCount).toBe(100);
    const lastProject = store.getState().project;
    store.close();
    store.close();
    expect(() => store.execute(setPixel(1), "Closed")).toThrow(/closed/i);
    expect(store.getState().project).toBe(lastProject);
  });
});

async function remote(protocol = "dottery-watch-v1") {
  vi.stubGlobal("WebSocket", FakeWebSocket);
  const source = project();
  const promise = connectDaemonStore("http://127.0.0.1:7433", source.id);
  const socket = FakeWebSocket.instances.at(-1);
  if (!socket) throw new Error("Missing socket");
  socket.protocol = protocol;
  socket.open();
  socket.receive(snapshotMessage(source));
  return { store: await promise, source, socket };
}

function remotePatch(source: Project, color = 255, revision = 1) {
  return {
    type: "patch",
    projectId: source.id,
    revision,
    patch: historyPatch(serializeProject(source), color),
    origin: "ai:artist",
    history: { undoCount: 1, redoCount: 0, undoLabel: "Remote pixel" },
  };
}

describe("daemon DocumentStore", () => {
  test("sends an explicit command revision and never queues a known stale edit", async () => {
    const { store, source, socket } = await remote();
    try {
      store.execute(setPixel(100), "Prepared edit", 0);
      const request = JSON.parse(socket.sent[0] ?? "null") as { requestId: string };
      expect(request).toMatchObject({ type: "command", expectedRevision: 0 });
      socket.receive(remotePatch(source));
      socket.receive({ type: "error", requestId: request.requestId, error: "Revision changed" });
      expect(() => store.execute(setPixel(200), "Known stale edit", 0)).toThrow(/changed/i);
      expect(socket.sent).toHaveLength(1);
      expect(store.getState()).toMatchObject({ revision: 1, pending: false });
      store.execute(setPixel(200), "Unconditional edit");
      expect(JSON.parse(socket.sent[1] ?? "null")).not.toHaveProperty("expectedRevision");
    } finally {
      store.close();
    }
  });

  test("coalesces AI review notifications and refreshes missed review changes on reconnect", async () => {
    vi.useFakeTimers();
    const initial = {
      mode: "checkpoints",
      stopped: false,
      epoch: 0,
      scope: { readOnly: false, protectedLayers: [], allowedLayers: null, region: null },
      status: null,
      plan: [],
      layerNotes: [],
      checkpoint: null,
      snapshots: [],
      variants: [],
    } satisfies AiReviewState;
    let reply: AiReviewState = initial;
    let reviewReads = 0;
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.endsWith("/editor")) return Response.json({ sequence: 0, actions: [] });
      expect(url).toBe("http://127.0.0.1:7433/api/projects/project/ai");
      reviewReads++;
      return Response.json(reply);
    });
    const { store, socket, source } = await remote("dottery-editor-v1");
    try {
      await vi.advanceTimersByTimeAsync(0);
      expect(store.aiReview?.getState().review).toEqual(initial);
      expect(reviewReads).toBe(1);
      reply = { ...initial, status: { text: "Blocking in", reason: "Check silhouette" } };
      const changed = { type: "ai-review-changed", projectId: "project" };
      socket.receive({ ...changed, projectId: "another-project" });
      socket.receive({ ...changed, extra: true });
      await vi.advanceTimersByTimeAsync(500);
      expect(reviewReads).toBe(1);
      for (let index = 0; index < 20; index++) socket.receive(changed);
      await vi.advanceTimersByTimeAsync(500);
      expect(store.aiReview?.getState().review).toEqual(reply);
      expect(reviewReads).toBe(2);
      expect(store.getState()).toMatchObject({ status: "ready", revision: 0 });

      socket.close();
      reply = { ...reply, stopped: true, epoch: 1 };
      await vi.advanceTimersByTimeAsync(250);
      const reconnected = FakeWebSocket.instances.at(-1);
      if (!reconnected || reconnected === socket) throw new Error("Missing reconnect socket");
      reconnected.protocol = "dottery-editor-v1";
      reconnected.open();
      reconnected.receive(snapshotMessage(source));
      await vi.advanceTimersByTimeAsync(0);
      expect(store.aiReview?.getState().review).toEqual(reply);
      expect(reviewReads).toBe(3);
    } finally {
      store.close();
    }
  });

  test("sends STOP on the dedicated route while both an artwork edit and a review edit are pending", async () => {
    vi.useFakeTimers();
    const review: AiReviewState = {
      mode: "autopilot",
      stopped: false,
      epoch: 0,
      scope: { readOnly: false, protectedLayers: [], allowedLayers: null, region: null },
      status: null,
      plan: [],
      layerNotes: [],
      checkpoint: null,
      snapshots: [],
      variants: [],
    };
    let finishConfigure: (response: Response) => void = () => {};
    const configureResponse = new Promise<Response>((resolve) => {
      finishConfigure = resolve;
    });
    const requests: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url.endsWith("/editor")) return Response.json({ sequence: 0, actions: [] });
      if (init.method !== "POST") return Response.json(review);
      const body = JSON.parse(String(init.body));
      requests.push({ url, body });
      if (url.endsWith("/ai")) return configureResponse;
      if (url.endsWith("/ai/stop")) {
        review.stopped = true;
        return Response.json(review);
      }
      throw new Error(`Unexpected request: ${url}`);
    });
    const { store } = await remote("dottery-editor-v1");
    try {
      await vi.advanceTimersByTimeAsync(0);
      const api = store.aiReview;
      if (!api) throw new Error("Missing AI review controls");
      const configure = api.send({ type: "configure", mode: "checkpoints" });
      store.execute(setPixel(255), "An unacknowledged user edit");
      expect(store.getState().pending).toBe(true);
      const stop = api.send({ type: "stop" });
      expect(requests).toEqual([
        {
          url: "http://127.0.0.1:7433/api/projects/project/ai",
          body: { type: "configure", mode: "checkpoints" },
        },
        { url: "http://127.0.0.1:7433/api/projects/project/ai/stop", body: {} },
      ]);
      await vi.advanceTimersByTimeAsync(500);
      await stop;
      expect(api.getState().review?.stopped).toBe(true);
      expect(store.getState().pending).toBe(true);
      review.mode = "checkpoints";
      finishConfigure(Response.json(review));
      await vi.advanceTimersByTimeAsync(500);
      await configure;
      expect(api.getState().review).toMatchObject({ mode: "checkpoints", stopped: true });
    } finally {
      store.close();
    }
  });

  test("hydrates editor actions, then applies live actions once without changing revision or Watch", async () => {
    const live = { type: "zoom", zoom: 12 };
    const hydrate = { type: "references", visible: false };
    let respond: (reply: Response) => void = () => {};
    const response = new Promise<Response>((resolve) => {
      respond = resolve;
    });
    const fetchEditor = vi.fn(() => response);
    vi.stubGlobal("fetch", fetchEditor);
    const { store, socket } = await remote("dottery-editor-v1");
    try {
      const before = store.getState();
      const actions: unknown[] = [];
      store.subscribeEditor?.((action) => actions.push(action));
      expect(socket.offered).toContain("dottery-editor-v1");
      expect(before.watchSupported).toBe(true);
      expect(fetchEditor).toHaveBeenCalledWith(
        "http://127.0.0.1:7433/api/projects/project/editor",
        expect.objectContaining({ redirect: "error" }),
      );
      const event = { type: "editor-control", projectId: "project", sequence: 2, action: live };
      socket.receive(event);
      expect(actions).toEqual([]);
      respond(
        Response.json({ sequence: 1, actions: [{ ...event, sequence: 1, action: hydrate }] }),
      );
      await vi.waitFor(() => expect(actions).toEqual([hydrate, live]));
      socket.receive(event);
      expect(actions).toEqual([hydrate, live]);
      socket.receive({ type: "watch-state", projectId: "project", paused: true });
      expect(store.getState()).toMatchObject({
        aiPaused: true,
        revision: 0,
        history: before.history,
      });
      expect(store.getState().project).toBe(before.project);
    } finally {
      store.close();
    }
  });

  test("reconnect restores only missed editor actions, without repeating relative pan", async () => {
    vi.useFakeTimers();
    const pan = { type: "pan", dx: 14, dy: -8 };
    const grid = { type: "grid", visible: false };
    const editorEvent = (sequence: number, action: unknown) => ({
      type: "editor-control",
      projectId: "project",
      sequence,
      action,
    });
    const initial = [editorEvent(1, pan)];
    const missed = [...initial, editorEvent(2, grid)];
    const fetchEditor = vi
      .fn()
      .mockImplementationOnce(() =>
        Promise.resolve(Response.json({ sequence: 1, actions: initial })),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(Response.json({ sequence: 2, actions: missed })),
      );
    vi.stubGlobal("fetch", (url: string) =>
      url.endsWith("/editor")
        ? fetchEditor()
        : Promise.resolve(new Response(null, { status: 404 })),
    );
    const { store, source, socket } = await remote("dottery-editor-v1");
    try {
      const actions: unknown[] = [];
      store.subscribeEditor?.((action) => actions.push(action));
      await vi.waitFor(() => expect(actions).toEqual([pan]));
      socket.close();
      await vi.advanceTimersByTimeAsync(250);
      const reconnected = FakeWebSocket.instances.at(-1);
      expect(reconnected).not.toBe(socket);
      if (!reconnected) throw new Error("Missing reconnect socket");
      reconnected.protocol = "dottery-editor-v1";
      reconnected.open();
      reconnected.receive(snapshotMessage(source));
      await vi.waitFor(() => expect(actions).toEqual([pan, grid]));
      expect(fetchEditor).toHaveBeenCalledTimes(2);
      expect(store.getState()).toMatchObject({
        status: "ready",
        revision: 0,
        watchSupported: true,
      });
    } finally {
      store.close();
    }
  });

  test("editor hydration and live delivery drop selections from older artwork revisions", async () => {
    let respond: (reply: Response) => void = () => {};
    const response = new Promise<Response>((resolve) => {
      respond = resolve;
    });
    vi.stubGlobal("fetch", () => response);
    const { store, socket, source } = await remote("dottery-editor-v1");
    try {
      const actions: unknown[] = [];
      store.subscribeEditor?.((action, documentRevision) =>
        actions.push({ action, documentRevision }),
      );
      const action = { type: "selection", target, mask: null };
      const editorEvent = {
        type: "editor-control",
        projectId: "project",
        sequence: 1,
        action,
        documentRevision: 0,
      };
      socket.receive(remotePatch(source));
      socket.receive({ ...editorEvent, sequence: 2 });
      socket.receive({ ...editorEvent, sequence: 3, documentRevision: 1 });
      respond(Response.json({ sequence: 1, actions: [editorEvent] }));
      await vi.waitFor(() => expect(actions).toEqual([{ action, documentRevision: 1 }]));
      expect(store.getState().revision).toBe(1);
    } finally {
      store.close();
    }
  });

  test("a malformed editor control cannot freeze or roll back the shared artwork", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(Response.json({ sequence: 0, actions: [] })));
    const { store, socket, source } = await remote("dottery-editor-v1");
    try {
      const before = store.getState();
      socket.receive({
        type: "editor-control",
        projectId: "project",
        sequence: 1,
        action: { type: "zoom", zoom: 1.5 },
      });
      expect(store.getState()).toBe(before);
      socket.receive(remotePatch(source));
      expect(store.getState().revision).toBe(1);
      expect(store.getState().project.sprites[0]?.cels[0]?.buffer.data[0]).toBe(255);
    } finally {
      store.close();
    }
  });

  test("Watch controls wait for the daemon and do not advance the artwork revision", async () => {
    const { store, socket } = await remote();
    try {
      const original = store.getState();
      expect(socket.offered).toEqual(["dottery-v1", "dottery-watch-v1", "dottery-editor-v1"]);
      expect(original.watchSupported).toBe(true);
      store.setAiPaused?.(true);
      const sent = JSON.parse(socket.sent.at(-1) ?? "null") as { requestId: string };
      expect(sent).toMatchObject({ type: "watch-control", paused: true });
      expect(store.getState().aiPaused).toBe(false);
      expect(store.getState().pending).toBe(true);
      socket.receive({ type: "watch-state", projectId: "project", paused: true });
      socket.receive({ type: "ack", requestId: sent.requestId, revision: 0 });
      expect(store.getState()).toMatchObject({ aiPaused: true, pending: false, revision: 0 });
      expect(store.getState().project).toBe(original.project);
      expect(store.getState().history).toEqual(original.history);
    } finally {
      store.close();
    }
  });

  test("legacy daemons retain the shared editing path without Watch control", async () => {
    const { store, source, socket } = await remote("dottery-v1");
    try {
      expect(store.getState()).toMatchObject({ status: "ready", watchSupported: false });
      expect(() => store.setAiPaused?.(true)).toThrow(/Watch/i);
      expect(socket.sent).toHaveLength(0);
      socket.receive(remotePatch(source));
      expect(store.getState()).toMatchObject({ status: "ready", revision: 1 });
    } finally {
      store.close();
    }
  });

  test("hydrates first, applies an ordered own echo, and waits for its ack", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const source = project();
    const promise = connectDaemonStore("http://127.0.0.1:7433", "project");
    const socket = FakeWebSocket.instances[0];
    expect(socket).toBeDefined();
    socket?.open();
    socket?.receive(snapshotMessage(source));
    const store = await promise;
    const beforeProject = store.getState().project;
    store.execute(setPixel(255), "Paint");
    expect(store.getState().pending).toBe(true);
    const command = JSON.parse(socket?.sent[0] ?? "null") as { requestId: string; origin: string };
    const patch = historyPatch(serializeProject(source), 255);
    socket?.receive({
      type: "patch",
      projectId: "project",
      revision: 1,
      patch,
      origin: "user",
      history: { undoCount: 1, redoCount: 0, undoLabel: "Paint" },
    });
    expect(store.getState().project).toBe(beforeProject);
    expect(store.getState().pending).toBe(true);
    expect(store.getState().revision).toBe(1);
    expect(command.origin).toBe("user");
    socket?.receive({ type: "ack", requestId: command.requestId, revision: 1 });
    expect(store.getState().pending).toBe(false);
    expect(store.getState().status).toBe("ready");
    store.close();
  });

  test("freezes on a revision gap and accepts edits only after a fresh snapshot", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const promise = connectDaemonStore("ws://127.0.0.1:7433", "project");
    const socket = FakeWebSocket.instances[0];
    socket?.open();
    const source = project();
    socket?.receive(snapshotMessage(source));
    const store = await promise;
    const original = store.getState().project;
    const patch = historyPatch(serializeProject(source), 100);
    socket?.receive({
      type: "patch",
      projectId: "project",
      revision: 2,
      patch,
      origin: "ai:artist",
      history: { undoCount: 1, redoCount: 0 },
    });
    expect(store.getState().status).toBe("disconnected");
    expect(store.getState().error).toMatch(/revision|sync|resync/i);
    expect(() => store.execute(setPixel(1), "Blocked")).toThrow(/ready|connection|sync/i);
    expect(JSON.parse(socket?.sent.at(-1) ?? "null")).toEqual({ type: "resync" });

    const replacement = project("Replacement");
    socket?.receive(snapshotMessage(replacement, 4));
    expect(store.getState().status).toBe("ready");
    expect(store.getState().project).not.toBe(original);
    expect(store.getState().project.name).toBe("Replacement");
    store.close();
  });

  test("rejects non-loopback or ambiguous daemon URLs", async () => {
    await expect(connectDaemonStore("https://example.com", "project")).rejects.toThrow(/loopback/i);
    await expect(connectDaemonStore("http://127.0.0.1:7433/api", "project")).rejects.toThrow(
      /path|base/i,
    );
    await expect(connectDaemonStore("http://user@127.0.0.1:7433", "project")).rejects.toThrow(
      /credential|username/i,
    );
  });

  test("ignores duplicate echoes without replacing identity or emitting state", async () => {
    const { store, source, socket } = await remote();
    const project = store.getState().project;
    const buffer = project.sprites[0]?.cels[0]?.buffer;
    const patch = remotePatch(source);
    socket.receive(patch);
    const confirmed = store.getState();
    socket.receive(patch);
    expect(store.getState()).toBe(confirmed);
    expect(store.getState().project).toBe(project);
    expect(project.sprites[0]?.cels[0]?.buffer).toBe(buffer);
    expect(buffer?.data[0]).toBe(255);
    expect(source.sprites[0]?.cels[0]?.buffer.data[0]).toBe(0);
    store.close();
  });

  test("never settles pending on another user origin, unknown ack or unowned error", async () => {
    const { store, source, socket } = await remote();
    store.execute(setPixel(100), "Pending");
    const request = JSON.parse(socket.sent[0] ?? "null") as { requestId: string };
    socket.receive({ ...remotePatch(source), origin: "user" });
    expect(store.getState().pending).toBe(true);
    socket.receive({ type: "ack", requestId: "other-client", revision: 1 });
    expect(store.getState().pending).toBe(true);
    socket.receive({ type: "error", error: "A server notice" });
    expect(store.getState().pending).toBe(true);
    expect(() => store.undo()).toThrow(/pending/i);
    socket.receive({ type: "error", requestId: request.requestId, error: "Layer was removed" });
    expect(store.getState().pending).toBe(false);
    expect(store.getState().error).toBe("Layer was removed");
    expect(store.getState().revision).toBe(1);
    store.close();
  });

  test("no-op ack leaves confirmed project, revision and server history unchanged", async () => {
    const { store, socket } = await remote();
    const initial = store.getState();
    expect(store.redo()).toBeUndefined();
    const request = JSON.parse(socket.sent[0] ?? "null") as { requestId: string; type: string };
    expect(request.type).toBe("redo");
    socket.receive({ type: "ack", requestId: request.requestId, revision: 0 });
    expect(store.getState()).toMatchObject({ revision: 0, pending: false });
    expect(store.getState().project).toBe(initial.project);
    expect(store.getState().history).toBe(initial.history);
    store.close();
  });

  test("two replicas converge under same-pixel server order and shared undo", async () => {
    const first = await remote();
    const second = await remote();
    const authority = project();
    const history = new History(authority);
    const initial = serializeProject(authority);
    first.store.execute(setPixel(30), "First");
    second.store.execute(setPixel(80), "Second");
    expect(serializeProject(first.store.getState().project)).toBe(initial);
    expect(serializeProject(second.store.getState().project)).toBe(initial);
    for (const [index, command] of [setPixel(30), setPixel(80)].entries()) {
      const patch = history.execute(command);
      for (const replica of [first, second]) {
        replica.socket.receive({
          type: "patch",
          projectId: "project",
          revision: index + 1,
          patch,
          origin: "user",
          history: { undoCount: history.undoCount, redoCount: 0 },
        });
      }
    }
    for (const [index, replica] of [first, second].entries()) {
      const request = JSON.parse(replica.socket.sent[0] ?? "null") as { requestId: string };
      replica.socket.receive({ type: "ack", requestId: request.requestId, revision: index + 1 });
      expect(replica.store.getState().pending).toBe(false);
      expect(serializeProject(replica.store.getState().project)).toBe(serializeProject(authority));
    }
    const patch = history.undo();
    for (const replica of [first, second]) {
      replica.socket.receive({
        type: "patch",
        projectId: "project",
        revision: 3,
        patch,
        origin: "ai:assistant",
        history: { undoCount: 1, redoCount: 1 },
      });
      expect(replica.store.getState().revision).toBe(3);
      expect(replica.store.getState().origin).toBe("ai:assistant");
      expect(serializeProject(replica.store.getState().project)).toBe(serializeProject(authority));
      replica.store.close();
    }
  });

  test("ack without its ordered broadcast freezes until a newer snapshot", async () => {
    const { store, source, socket } = await remote();
    store.execute(setPixel(5), "Missing broadcast");
    const request = JSON.parse(socket.sent[0] ?? "null") as { requestId: string };
    socket.receive({ type: "ack", requestId: request.requestId, revision: 1 });
    expect(store.getState()).toMatchObject({ pending: false, revision: 0, status: "disconnected" });
    expect(() => store.undo()).toThrow(/not ready/);
    socket.receive(snapshotMessage(source, 1));
    expect(store.getState()).toMatchObject({ pending: false, revision: 1, status: "ready" });
    store.close();
  });

  test("disconnect discards uncertain requests, reconnects from snapshot and ignores old callbacks", async () => {
    vi.useFakeTimers();
    const { store, source, socket } = await remote();
    store.execute(setPixel(100), "Uncertain");
    const late = socket.onmessage;
    socket.close();
    expect(store.getState().status).toBe("disconnected");
    expect(store.getState().pending).toBe(false);
    expect(store.getState().error).toMatch(/not be replayed/);
    expect(() => store.redo()).toThrow(/not ready/);
    await vi.advanceTimersByTimeAsync(250);
    const reconnected = FakeWebSocket.instances.at(-1);
    reconnected?.open();
    expect(() => store.undo()).toThrow(/not ready/);
    reconnected?.receive(snapshotMessage(source, 3));
    expect(store.getState()).toMatchObject({ status: "ready", revision: 3, pending: false });
    expect(reconnected?.sent).toEqual([]);
    const ready = store.getState();
    late?.({ data: JSON.stringify(remotePatch(source)) });
    expect(store.getState()).toBe(ready);
    store.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeWebSocket.instances).toHaveLength(2);
  });

  test("reconnect attempts are bounded and close cancels a scheduled reconnect", async () => {
    vi.useFakeTimers();
    const { store, socket } = await remote();
    socket.close();
    for (const delay of [250, 500, 1000, 2000, 4000]) {
      await vi.advanceTimersByTimeAsync(delay);
      FakeWebSocket.instances.at(-1)?.close();
    }
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeWebSocket.instances).toHaveLength(6);
    expect(store.getState().error).toMatch(/Reload/);
    store.close();
    const second = await remote();
    second.socket.close();
    const count = FakeWebSocket.instances.length;
    second.store.close();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(FakeWebSocket.instances).toHaveLength(count);
  });

  test("stale or malformed replacement snapshots cannot unfreeze shared edits", async () => {
    const { store, source, socket } = await remote();
    socket.receive(remotePatch(source, 255, 2));
    socket.receive(snapshotMessage(source, 1));
    expect(store.getState()).toMatchObject({ status: "disconnected", revision: 0 });
    socket.receive({
      ...snapshotMessage(source, 2),
      snapshot: serializeProject(project()).replace('"id":"project"', '"id":"different"'),
    });
    expect(store.getState()).toMatchObject({ status: "disconnected", revision: 0 });
    expect(() => store.undo()).toThrow(/not ready/);
    socket.receive(snapshotMessage(source, 2));
    expect(store.getState()).toMatchObject({ status: "ready", revision: 2 });
    store.close();
  });

  test("large edit resync preserves its own pending request until ack, then replaces snapshot", async () => {
    const { store, source, socket } = await remote();
    store.execute(setPixel(100), "Large edit");
    const request = JSON.parse(socket.sent[0] ?? "null") as { requestId: string };
    socket.receive({
      type: "resync",
      projectId: "project",
      revision: 1,
      origin: "user",
      history: { undoCount: 1, redoCount: 0 },
    });
    expect(store.getState()).toMatchObject({ pending: true, status: "disconnected", revision: 0 });
    socket.receive({ type: "ack", requestId: request.requestId, revision: 1 });
    expect(store.getState()).toMatchObject({ pending: false, status: "disconnected" });
    socket.receive({ ...snapshotMessage(source, 1), history: { undoCount: 1, redoCount: 0 } });
    expect(store.getState()).toMatchObject({ pending: false, status: "ready", revision: 1 });
    store.close();
  });

  test.each([
    { revision: -1 },
    { revision: 1.5 },
    { revision: Number.MAX_SAFE_INTEGER + 1 },
    { origin: "ai:" },
    { origin: "user:other" },
    { history: { undoCount: 1, redoCount: 0, extra: true } },
    { history: { undoCount: 0, redoCount: 0, undoLabel: "Impossible" } },
    { history: { undoCount: 1, redoCount: -1 } },
    { projectId: "other" },
    { extra: true },
    { patch: { version: 1, projectId: "project", changes: [] } },
    {
      patch: {
        version: 1,
        projectId: "project",
        changes: [
          {
            kind: "pixels",
            target,
            width: 2,
            height: 1,
            colorMode: "rgba",
            pixels: [
              {
                index: 0,
                before: { r: 2, g: 0, b: 0, a: 255 },
                after: { r: 3, g: 0, b: 0, a: 255 },
              },
            ],
          },
        ],
      },
    },
  ])("rejects invalid metadata/patch without changing bytes: %j", async (changes) => {
    const { store, source, socket } = await remote();
    const before = serializeProject(store.getState().project);
    socket.receive({ ...remotePatch(source), ...changes });
    expect(store.getState().status).toBe("disconnected");
    expect(store.getState().revision).toBe(0);
    expect(serializeProject(store.getState().project)).toBe(before);
    expect(JSON.parse(socket.sent.at(-1) ?? "null")).toEqual({ type: "resync" });
    store.close();
  });

  test("initial protocol failure rejects and closes its connection", async () => {
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const result = connectDaemonStore("http://127.0.0.1:7433", "project");
    const rejected = expect(result).rejects.toThrow(/snapshot/i);
    const socket = FakeWebSocket.instances.at(-1);
    socket?.receive(remotePatch(project()));
    await rejected;
    expect(socket?.readyState).toBe(3);
  });
});
