import {
  AuditTrail,
  cloneProject,
  type EditorAction,
  type EditorControlEvent,
  type Project,
} from "@dottery/core";
import {
  applyPatch,
  type CommandData,
  History,
  type Patch,
  serializeCommand,
} from "@dottery/core/commands";
import type { HistoryState, Origin, WatchHint } from "@dottery/daemon/protocol";
import { type AiReviewConnection, createAiReviewConnection } from "./ai-review.js";
import { type AuditConnection, createAuditConnection } from "./audit.js";
import { createInboxConnection, type InboxConnection } from "./inbox.js";
import {
  boundedId,
  daemonBaseUrl,
  errorMessage,
  MAX_COMMAND_BYTES,
  MAX_TRANSPORT_BYTES,
  parseServerMessage,
  readBoundedJson,
  readEditorSnapshot,
  snapshotProject,
} from "./protocol.js";

const watchSocketProtocol = "dottery-watch-v1";
const editorSocketProtocol = "dottery-editor-v1";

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
  aiReview?: AiReviewConnection;
  audit?: AuditConnection;
  inbox?: InboxConnection;
  setAiPaused?(paused: boolean): void;
  exportNative?(): Promise<Blob>;
  /** Borrow a matching artwork and audit pair for immediate native encoding or worker hand-off. */
  getPersistedProject?(expectedRevision?: number): Project | undefined;
  getState(): DocumentState;
  subscribe(listener: () => void): () => void;
  subscribeEditor?(listener: (action: EditorAction, documentRevision?: number) => void): () => void;
  execute(command: CommandData, label: string, expectedRevision?: number): void;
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

function assertExpectedRevision(revision: number, expected: number | undefined): void {
  if (expected !== undefined && expected !== revision)
    throw new Error("The document changed after the edit was prepared.");
}

export function createStandaloneStore(input: Project): DocumentStore {
  const audit = new AuditTrail(input);
  const { audit: _audit, ...artwork } = input;
  const project = cloneProject(artwork),
    history = new History(project),
    events = subscriptions();
  let closed = false;
  let state: DocumentState = {
    project,
    revision: audit.lastRevision,
    history: historyMetadata(history),
    lastPatch: undefined,
    mode: "standalone",
    status: "ready",
    pending: false,
    origin: null,
    error: null,
  };
  function change(label: string, operation: () => Patch | undefined): void {
    if (closed) throw new Error("This document store is closed.");
    try {
      if (state.revision === Number.MAX_SAFE_INTEGER)
        throw new Error("Document revision limit reached.");
      const patch = operation();
      if (patch?.changes.length) {
        const revision = state.revision + 1;
        audit.append(project, patch, {
          revision,
          timestamp: new Date().toISOString(),
          origin: "user",
          label,
        });
        state = {
          ...state,
          revision,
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
    getPersistedProject(expectedRevision = state.revision) {
      if (closed || state.revision !== expectedRevision) return undefined;
      const attachment = audit.data;
      return attachment ? { ...project, audit: attachment } : project;
    },
    getState: () => state,
    subscribe: events.subscribe,
    execute: (command, label, expectedRevision) =>
      change(label, () => {
        assertExpectedRevision(state.revision, expectedRevision);
        return history.execute(command, { label });
      }),
    undo: () => change("Undo", () => history.undo()),
    redo: () => change("Redo", () => history.redo()),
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
  const aiReview = createAiReviewConnection(base, projectId);
  const events = subscriptions();
  type EditorInput = Pick<EditorControlEvent, "action" | "documentRevision">;
  type EditorListener = (action: EditorAction, documentRevision?: number) => void;
  const editorListeners = new Set<EditorListener>();
  let initialActions: EditorInput[] = [];
  let editorSequence = 0;
  let editorRequest: { controller: AbortController; events: EditorControlEvent[] } | undefined;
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
  let httpEditing = false;
  let sequence = 0;
  const clientId = crypto.randomUUID();
  const nativeExportLifetime = new AbortController();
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
  function cancelEditorSync(): void {
    editorRequest?.controller.abort();
    editorRequest = undefined;
  }
  function isStaleSelection({ documentRevision }: EditorInput): boolean {
    return (
      documentRevision !== undefined && state !== undefined && documentRevision < state.revision
    );
  }
  function emitEditor(event: EditorControlEvent): void {
    const { action } = event;
    const input: EditorInput =
      action.type === "selection"
        ? { action, documentRevision: event.documentRevision ?? state?.revision }
        : { action };
    if (isStaleSelection(input)) return;
    if (!editorListeners.size) {
      if (initialActions.length === 128) initialActions.shift();
      initialActions.push(input);
      return;
    }
    for (const listener of [...editorListeners]) listener(action, input.documentRevision);
  }
  function synchronizeEditor(current: WebSocket, queued: EditorControlEvent[] = []): void {
    cancelEditorSync();
    const requiredSequence = queued[0]?.sequence ?? 0;
    const request = { controller: new AbortController(), events: queued };
    editorRequest = request;
    void fetch(`${base}/api/projects/${encodeURIComponent(projectId)}/editor`, {
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any([request.controller.signal, AbortSignal.timeout(10_000)]),
    })
      .then((response) => readEditorSnapshot(response, projectId))
      .then((snapshot) => {
        if (editorRequest !== request || socket !== current) return;
        editorRequest = undefined;
        if (snapshot.sequence < requiredSequence) return;
        if (snapshot.sequence > editorSequence) {
          const previous = editorSequence;
          editorSequence = snapshot.sequence;
          for (const event of snapshot.actions) if (event.sequence > previous) emitEditor(event);
        }
        for (const event of request.events) receiveEditor(current, event);
      })
      .catch(() => {
        // View-control availability is independent of confirmed artwork editing.
        if (editorRequest === request) editorRequest = undefined;
      });
  }
  function receiveEditor(current: WebSocket, message: EditorControlEvent): void {
    if (current.protocol !== editorSocketProtocol || message.sequence <= editorSequence) return;
    if (editorRequest) {
      if (editorRequest.events.length < 128) editorRequest.events.push(message);
      else synchronizeEditor(current, [message]);
      return;
    }
    if (message.sequence !== editorSequence + 1) {
      synchronizeEditor(current, [message]);
      return;
    }
    editorSequence = message.sequence;
    emitEditor(message);
  }
  function discardEditorSelections(): void {
    cancelEditorSync();
    initialActions = initialActions.filter(({ action }) => action.type !== "selection");
  }
  function disconnect(message: string): void {
    if (closed) return;
    clearDeadline();
    discardEditorSelections();
    aiReview.disconnect();
    const uncertain = pending !== undefined || httpEditing;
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
    discardEditorSelections();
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
        ["dottery-v1", watchSocketProtocol, editorSocketProtocol],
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
      let messageType: unknown;
      try {
        if (
          typeof event.data !== "string" ||
          event.data.length > MAX_TRANSPORT_BYTES ||
          new TextEncoder().encode(event.data).byteLength > MAX_TRANSPORT_BYTES
        )
          throw new Error("Invalid daemon message size.");
        const input: unknown = JSON.parse(event.data);
        messageType = (input as { type?: unknown } | null)?.type;
        if (
          (messageType === "editor-control" || messageType === "ai-review-changed") &&
          current.protocol !== editorSocketProtocol
        )
          return;
        const message = parseServerMessage(input);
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
        if (message.type === "editor-control") {
          if (state && !awaitingSnapshot && message.projectId === projectId) {
            // Older peers omit the stamp; capture the artwork revision before buffering the event.
            const input =
              message.action.type === "selection" && message.documentRevision === undefined
                ? { ...message, documentRevision: state.revision }
                : message;
            receiveEditor(current, input);
          }
          return;
        }
        if (message.type === "ai-review-changed") {
          if (message.projectId === projectId) aiReview.invalidate();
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
            pending: pending !== undefined || httpEditing,
            origin: state?.origin ?? null,
            watchSupported: [watchSocketProtocol, editorSocketProtocol].includes(current.protocol),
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
          const supportsEditor = current.protocol === editorSocketProtocol;
          if (supportsEditor) synchronizeEditor(current);
          aiReview.connect(supportsEditor);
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
        if (messageType === "editor-control") {
          if (state && !awaitingSnapshot && !editorRequest) synchronizeEditor(current);
        } else if (messageType !== "ai-review-changed")
          resync(`Could not synchronize the shared project. ${errorMessage(cause)}`);
      }
    };
  }
  function send(
    input:
      | { type: "command"; command: CommandData; label: string; expectedRevision?: number }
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
    if (state.pending || httpEditing)
      throw new Error("Wait for the pending edit to be acknowledged.");
    if (input.type === "command") {
      assertExpectedRevision(state.revision, input.expectedRevision);
      if (!input.label.trim() || input.label.length > 256)
        throw new Error("Invalid command label.");
    }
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
  async function confirmHttpEdit<Reply extends { revision: number }>(
    expectedRevision: number,
    blockedMessage: string,
    resyncMessage: string,
    request: () => Promise<Reply>,
  ): Promise<Reply> {
    if (
      closed ||
      httpEditing ||
      state?.status !== "ready" ||
      state.pending ||
      state.revision !== expectedRevision
    )
      throw new Error(blockedMessage);
    httpEditing = true;
    update({ pending: true, error: null });
    try {
      const reply = await request();
      if (!closed && state.revision < reply.revision) {
        highWater = Math.max(highWater, reply.revision);
        if (state.status === "ready") resync(resyncMessage);
      }
      return reply;
    } finally {
      httpEditing = false;
      if (!closed) update({ pending: pending !== undefined });
    }
  }
  const audit = createAuditConnection(base, projectId);
  const inbox = createInboxConnection(base, projectId);
  const store: DocumentStore = {
    aiReview: aiReview.connection,
    audit: {
      ...audit,
      restore: (revision, expectedRevision) =>
        confirmHttpEdit(
          expectedRevision,
          "The shared project changed. Check the current revision before restoring.",
          "Confirming the replay restore…",
          () => audit.restore(revision, expectedRevision),
        ),
    },
    setAiPaused: (paused) => {
      if (!state?.watchSupported) throw new Error("The daemon does not support Watch controls.");
      send({ type: "watch-control", paused });
    },
    inbox: {
      list: inbox.list,
      adopt: (itemId, spriteId, mode, expectedRevision, signal) =>
        confirmHttpEdit(
          expectedRevision,
          "Wait for the shared project to sync before adopting an image.",
          "Confirming the Inbox edit…",
          () => inbox.adopt(itemId, spriteId, mode, expectedRevision, signal),
        ),
    },
    async exportNative() {
      if (closed || state?.status !== "ready" || state.pending)
        throw new Error("Wait for the shared project to sync before saving.");
      const response = await fetch(`${base}/api/projects/${encodeURIComponent(projectId)}/export`, {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ format: "native" }),
        signal: AbortSignal.any([nativeExportLifetime.signal, AbortSignal.timeout(30_000)]),
      });
      if (!response.ok) {
        const reply = (await readBoundedJson(response, 8192, "native export error").catch(
          () => null,
        )) as { error?: unknown } | null;
        throw new Error(
          typeof reply?.error === "string" && reply.error.trim()
            ? reply.error.slice(0, 512)
            : "Could not export the shared project.",
        );
      }
      const length = Number(response.headers.get("content-length"));
      const invalid = "The shared project export has an invalid size.";
      if (!Number.isSafeInteger(length) || length <= 0 || length > MAX_TRANSPORT_BYTES) {
        await response.body?.cancel();
        throw new Error(invalid);
      }
      const archive = await response.blob();
      if (archive.size !== length) throw new Error(invalid);
      nativeExportLifetime.signal.throwIfAborted();
      return archive;
    },
    getState() {
      if (!state) throw new Error("The daemon snapshot is not ready.");
      return state;
    },
    subscribe: events.subscribe,
    subscribeEditor(listener) {
      editorListeners.add(listener);
      const actions = initialActions;
      initialActions = [];
      for (const input of actions)
        if (!isStaleSelection(input)) listener(input.action, input.documentRevision);
      return () => editorListeners.delete(listener);
    },
    execute: (command, label, expectedRevision) =>
      send({ type: "command", command, label, expectedRevision }),
    undo: () => send({ type: "undo" }),
    redo: () => send({ type: "redo" }),
    close() {
      if (closed) return;
      closed = true;
      nativeExportLifetime.abort();
      clearTimeout(timer);
      clearDeadline();
      cancelEditorSync();
      aiReview.disconnect();
      pending = undefined;
      signal?.removeEventListener("abort", cancel);
      const current = socket;
      socket = undefined;
      detach(current);
      update({ status: "disconnected", pending: false, lastPatch: undefined });
      events.clear();
      editorListeners.clear();
      initialActions = [];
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
