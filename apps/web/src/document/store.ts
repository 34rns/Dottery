import { cloneProject, type Project } from "@dottery/core";
import {
  applyPatch,
  type CommandData,
  History,
  type Patch,
  serializeCommand,
} from "@dottery/core/commands";
import type { HistoryState, Origin, WatchHint } from "@dottery/daemon/protocol";
import { createInboxConnection, type InboxConnection } from "./inbox.js";
import {
  boundedId,
  daemonBaseUrl,
  errorMessage,
  MAX_COMMAND_BYTES,
  MAX_TRANSPORT_BYTES,
  parseServerMessage,
  snapshotProject,
} from "./protocol.js";

const watchSocketProtocol = "dottery-watch-v1";

export interface DocumentState {
  project: Project;
  revision: number;
  history: HistoryState;
  lastPatch: Patch | undefined;
  mode: "standalone" | "daemon";
  status: "connecting" | "ready" | "disconnected";
  pending: boolean;
  origin: Origin | null;
  watchHint?: WatchHint | undefined;
  watchSupported?: boolean;
  aiPaused?: boolean;
  error: string | null;
}

export interface DocumentStore {
  inbox?: InboxConnection;
  setAiPaused?(paused: boolean): void;
  getState(): DocumentState;
  subscribe(listener: () => void): () => void;
  execute(command: CommandData, label: string): void;
  undo(): void;
  redo(): void;
  close(): void;
}

function subscriptions() {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit() {
      for (const listener of [...listeners]) listener();
    },
    clear() {
      listeners.clear();
    },
  };
}

function historyMetadata(history: History): HistoryState {
  return {
    undoCount: history.undoCount,
    redoCount: history.redoCount,
    ...(history.undoLabel === undefined ? {} : { undoLabel: history.undoLabel }),
    ...(history.redoLabel === undefined ? {} : { redoLabel: history.redoLabel }),
  };
}

export function createStandaloneStore(input: Project): DocumentStore {
  const project = cloneProject(input),
    history = new History(project),
    events = subscriptions();
  let closed = false;
  let state: DocumentState = {
    project,
    revision: 0,
    history: historyMetadata(history),
    lastPatch: undefined,
    mode: "standalone",
    status: "ready",
    pending: false,
    origin: null,
    error: null,
  };
  function change(operation: () => Patch | undefined): void {
    if (closed) throw new Error("This document store is closed.");
    try {
      if (state.revision === Number.MAX_SAFE_INTEGER)
        throw new Error("Document revision limit reached.");
      const patch = operation();
      if (patch?.changes.length) {
        state = {
          ...state,
          revision: state.revision + 1,
          history: historyMetadata(history),
          lastPatch: patch,
          origin: "user",
          error: null,
        };
        events.emit();
      } else if (state.error) {
        state = { ...state, error: null };
        events.emit();
      }
    } catch (cause) {
      const error = errorMessage(cause);
      if (error !== state.error) {
        state = { ...state, error, lastPatch: undefined };
        events.emit();
      }
      throw cause;
    }
  }
  return {
    getState: () => state,
    subscribe: events.subscribe,
    execute: (command, label) => change(() => history.execute(command, { label })),
    undo: () => change(() => history.undo()),
    redo: () => change(() => history.redo()),
    close() {
      if (closed) return;
      closed = true;
      state = { ...state, status: "disconnected", lastPatch: undefined };
      events.emit();
      events.clear();
    },
  };
}

export async function connectDaemonStore(
  baseUrl: string,
  projectId: string,
): Promise<DocumentStore> {
  return connectDaemonStoreWithSignal(baseUrl, projectId);
}

/** Gate-owned startup can be canceled before its first snapshot or on unmount. */
export async function connectDaemonStoreWithSignal(
  baseUrl: string,
  projectId: string,
  signal?: AbortSignal,
): Promise<DocumentStore> {
  const base = daemonBaseUrl(baseUrl);
  boundedId(projectId);
  const events = subscriptions();
  let state: DocumentState | undefined;
  let socket: WebSocket | undefined;
  let closed = false,
    awaitingSnapshot = true,
    highWater = 0,
    attempts = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let pending: { id: string; revision: number } | undefined;
  let resyncWatch: { revision: number; hint: WatchHint } | undefined;
  let adopting = false;
  let sequence = 0;
  const clientId = crypto.randomUUID();
  let resolveInitial: (store: DocumentStore) => void, rejectInitial: (cause: Error) => void;
  const initial = new Promise<DocumentStore>((resolve, reject) => {
    resolveInitial = resolve;
    rejectInitial = reject;
  });

  function update(changes: Partial<DocumentState>): void {
    if (
      !state ||
      !Object.entries(changes).some(([key, value]) => state?.[key as keyof DocumentState] !== value)
    )
      return;
    state = { ...state, ...changes };
    events.emit();
  }
  function clearDeadline(): void {
    clearTimeout(deadline);
    deadline = undefined;
  }
  function detach(current: WebSocket | undefined): void {
    if (!current) return;
    current.onopen = null;
    current.onmessage = null;
    current.onclose = null;
    current.onerror = null;
    current.close();
  }
  function disconnect(message: string): void {
    if (closed) return;
    clearDeadline();
    const uncertain = pending !== undefined || adopting;
    pending = undefined;
    resyncWatch = undefined;
    awaitingSnapshot = true;
    const current = socket;
    socket = undefined;
    detach(current);
    if (!state) {
      closed = true;
      signal?.removeEventListener("abort", cancel);
      rejectInitial(new Error(message));
      return;
    }
    update({
      status: "disconnected",
      pending: false,
      lastPatch: undefined,
      watchHint: undefined,
      error: uncertain
        ? `${message} The pending edit may have reached the daemon; it will not be replayed.`
        : message,
    });
    if (attempts >= 5) {
      update({ error: `${state.error} Reload to reconnect.` });
      return;
    }
    timer = setTimeout(open, Math.min(250 * 2 ** attempts++, 5000));
  }
  function resync(message: string): void {
    if (!state) {
      disconnect(message);
      return;
    }
    update({ status: "disconnected", lastPatch: undefined, watchHint: undefined, error: message });
    if (awaitingSnapshot) return;
    awaitingSnapshot = true;
    try {
      socket?.send(JSON.stringify({ type: "resync" }));
    } catch {
      disconnect("Could not request a fresh snapshot.");
      return;
    }
    clearDeadline();
    deadline = setTimeout(() => disconnect("Snapshot resync timed out."), 10_000);
  }
  function open(): void {
    if (closed) return;
    awaitingSnapshot = true;
    let current: WebSocket;
    try {
      current = new WebSocket(
        `${base.replace(/^http:/, "ws:")}/api/projects/${encodeURIComponent(projectId)}/events`,
        ["dottery-v1", watchSocketProtocol],
      );
    } catch (cause) {
      disconnect(errorMessage(cause));
      return;
    }
    socket = current;
    clearDeadline();
    deadline = setTimeout(() => disconnect("The daemon did not send a snapshot in time."), 10_000);
    current.onclose = () => {
      if (socket === current) disconnect("Connection lost. Reconnecting to the shared project…");
    };
    current.onerror = () => {
      if (socket === current) disconnect("Could not connect to the local daemon.");
    };
    current.onmessage = (event) => {
      if (closed || socket !== current) return;
      try {
        if (
          typeof event.data !== "string" ||
          event.data.length > MAX_TRANSPORT_BYTES ||
          new TextEncoder().encode(event.data).byteLength > MAX_TRANSPORT_BYTES
        )
          throw new Error("Invalid daemon message size.");
        const message = parseServerMessage(JSON.parse(event.data));
        if (message.type === "error") {
          if (!state) {
            disconnect(message.error);
            return;
          }
          if (pending && message.requestId === pending.id) {
            pending = undefined;
            if (!awaitingSnapshot) clearDeadline();
            update({ pending: false, error: message.error, lastPatch: undefined });
          } else update({ error: message.error, lastPatch: undefined });
          return;
        }
        if (message.type === "ack") {
          if (!state) throw new Error("Expected the daemon snapshot first.");
          if (message.requestId !== pending?.id) return;
          if (message.revision < pending.revision)
            throw new Error("Invalid acknowledgment revision.");
          pending = undefined;
          if (!awaitingSnapshot) clearDeadline();
          update({ pending: false });
          if (message.revision > highWater) {
            highWater = message.revision;
            resync("Acknowledgment requires a fresh snapshot.");
          }
          return;
        }
        if (message.projectId !== projectId) throw new Error("Daemon project ID does not match.");
        if (message.type === "watch-state") {
          if (state?.watchSupported && !awaitingSnapshot) update({ aiPaused: message.paused });
          return;
        }
        if (message.type === "snapshot") {
          if (!awaitingSnapshot || message.revision < highWater)
            throw new Error("Invalid or stale snapshot revision.");
          const project = snapshotProject(message, projectId);
          highWater = message.revision;
          awaitingSnapshot = false;
          attempts = 0;
          clearDeadline();
          state = {
            project,
            revision: message.revision,
            history: message.history,
            lastPatch: undefined,
            mode: "daemon",
            status: "ready",
            pending: pending !== undefined || adopting,
            origin: state?.origin ?? null,
            watchSupported: current.protocol === watchSocketProtocol,
            aiPaused: message.aiPaused ?? false,
            ...(resyncWatch?.revision === message.revision ? { watchHint: resyncWatch.hint } : {}),
            error: null,
          };
          resyncWatch = undefined;
          if (pending)
            deadline = setTimeout(
              () => disconnect("The pending edit was not acknowledged."),
              30_000,
            );
          events.emit();
          resolveInitial(store);
          return;
        }
        if (!state) throw new Error("Expected the daemon snapshot first.");
        highWater = Math.max(highWater, message.revision);
        if (awaitingSnapshot || message.revision <= state.revision) return;
        if (message.revision !== state.revision + 1) {
          resync("A revision was missed. Resyncing the shared project…");
          return;
        }
        if (message.type === "resync") {
          if (message.watch) resyncWatch = { revision: message.revision, hint: message.watch };
          update({ origin: message.origin });
          resync("A large edit requires a fresh snapshot.");
          return;
        }
        applyPatch(state.project, message.patch);
        update({
          revision: message.revision,
          history: message.history,
          lastPatch: message.patch,
          origin: message.origin,
          watchHint: message.watch,
          error: null,
        });
      } catch (cause) {
        resync(`Could not synchronize the shared project. ${errorMessage(cause)}`);
      }
    };
  }
  function send(
    input:
      | { type: "command"; command: CommandData; label: string }
      | { type: "undo" | "redo" }
      | { type: "watch-control"; paused: boolean },
  ): void {
    if (
      closed ||
      !state ||
      state.status !== "ready" ||
      awaitingSnapshot ||
      socket?.readyState !== 1
    )
      throw new Error("The shared document is not ready. Wait for connection and sync.");
    if (state.pending || adopting) throw new Error("Wait for the pending edit to be acknowledged.");
    if (input.type === "command" && (!input.label.trim() || input.label.length > 256))
      throw new Error("Invalid command label.");
    const requestId = `${clientId}:${++sequence}`;
    const envelope = JSON.stringify({
      requestId,
      ...(input.type === "watch-control" ? input : { ...input, origin: "user" }),
      ...(input.type === "command" ? { command: JSON.parse(serializeCommand(input.command)) } : {}),
    });
    if (new TextEncoder().encode(envelope).byteLength > MAX_COMMAND_BYTES)
      throw new Error("Command exceeds the 1 MiB transport limit.");
    pending = { id: requestId, revision: state.revision };
    update({ pending: true, error: null });
    deadline = setTimeout(() => disconnect("The pending edit was not acknowledged."), 30_000);
    try {
      socket.send(envelope);
    } catch (cause) {
      disconnect(errorMessage(cause));
      throw cause;
    }
  }
  const inbox = createInboxConnection(base, projectId);
  const store: DocumentStore = {
    setAiPaused: (paused) => {
      if (!state?.watchSupported) throw new Error("The daemon does not support Watch controls.");
      send({ type: "watch-control", paused });
    },
    inbox: {
      list: inbox.list,
      async adopt(itemId, spriteId, mode, expectedRevision, signal) {
        if (
          closed ||
          adopting ||
          state?.status !== "ready" ||
          state.pending ||
          state.revision !== expectedRevision
        )
          throw new Error("Wait for the shared project to sync before adopting an image.");
        adopting = true;
        update({ pending: true, error: null });
        try {
          const reply = await inbox.adopt(itemId, spriteId, mode, expectedRevision, signal);
          if (!closed && state.revision < reply.revision) {
            highWater = Math.max(highWater, reply.revision);
            if (state.status === "ready") resync("Confirming the Inbox edit…");
          }
          return reply;
        } finally {
          adopting = false;
          if (!closed) update({ pending: pending !== undefined });
        }
      },
    },
    getState() {
      if (!state) throw new Error("The daemon snapshot is not ready.");
      return state;
    },
    subscribe: events.subscribe,
    execute: (command, label) => send({ type: "command", command, label }),
    undo: () => send({ type: "undo" }),
    redo: () => send({ type: "redo" }),
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      clearDeadline();
      pending = undefined;
      signal?.removeEventListener("abort", cancel);
      const current = socket;
      socket = undefined;
      detach(current);
      update({ status: "disconnected", pending: false, lastPatch: undefined });
      events.clear();
    },
  };
  function cancel(): void {
    store.close();
    if (!state) rejectInitial(new DOMException("Connection canceled.", "AbortError"));
  }
  signal?.addEventListener("abort", cancel, { once: true });
  if (signal?.aborted) cancel();
  else if (signal)
    queueMicrotask(() => {
      if (!closed) open();
    });
  else open();
  return initial;
}
