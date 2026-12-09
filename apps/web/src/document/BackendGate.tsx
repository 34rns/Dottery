import { createProject, generateId, type Project, serializeProject } from "@dottery/core";
import { Fragment, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { actionButton } from "../actions/registry.js";
import { createDemoProject } from "../demo.js";
import {
  boundedId,
  DEFAULT_DAEMON_URL,
  daemonBaseUrl,
  errorMessage,
  MAX_COMMAND_BYTES,
  MAX_TRANSPORT_BYTES,
  parseProjectList,
  parseServerMessage,
  SharedProjectExistsError,
  snapshotProject,
} from "./protocol.js";
import {
  connectDaemonStoreWithSignal,
  createStandaloneStore,
  type DocumentStore,
} from "./store.js";
import "./backend.css";

export interface BackendGateProps {
  project?: Project;
  daemonUrl?: string;
  projectId?: string;
  children: (
    store: DocumentStore,
    replaceProject: (project: Project, initialOnion?: boolean) => Promise<void>,
    initialOnion: boolean,
  ) => ReactNode;
}

type ProjectSummary = ReturnType<typeof parseProjectList>[number];
type GateState =
  | { kind: "loading" }
  | { kind: "choice"; base: string; projects: ProjectSummary[] }
  | { kind: "error"; message: string }
  | { kind: "ready"; store: DocumentStore; instance: number; initialOnion: boolean };
type Operation = { controller: AbortController; stores: Set<DocumentStore>; busy: boolean };
class DaemonUnavailable extends Error {}

async function requestJson(base: string, signal: AbortSignal, snapshot?: string): Promise<unknown> {
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), 5000);
  try {
    let response: Response;
    try {
      response = await fetch(`${base}/api/projects`, {
        method: snapshot === undefined ? "GET" : "POST",
        signal: AbortSignal.any([signal, controller.signal]),
        credentials: "omit",
        redirect: "error",
        referrerPolicy: "no-referrer",
        ...(snapshot === undefined
          ? {}
          : {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ snapshot }),
            }),
      });
    } catch (cause) {
      throw new DaemonUnavailable(errorMessage(cause));
    }
    if (snapshot !== undefined && response.status === 409) throw new SharedProjectExistsError();
    if (!response.ok) throw new Error(`The local daemon returned HTTP ${response.status}.`);
    if (!response.body) throw new Error("The local daemon returned an empty response.");
    const limit = snapshot === undefined ? MAX_COMMAND_BYTES : MAX_TRANSPORT_BYTES;
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        length += result.value.byteLength;
        if (length > limit) throw new Error("The local daemon response is too large.");
        chunks.push(result.value);
      }
    } catch (cause) {
      await reader.cancel();
      throw cause;
    } finally {
      reader.releaseLock();
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } finally {
    clearTimeout(deadline);
  }
}

export function BackendGate({ project, daemonUrl, projectId, children }: BackendGateProps) {
  const [state, setState] = useState<GateState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const operation = useRef<Operation | null>(null);
  const instance = useRef(0);
  const first = useRef<HTMLButtonElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const title = useId();

  function accept(store: DocumentStore, current: Operation, initialOnion = false): void {
    if (current.controller.signal.aborted) {
      store.close();
      return;
    }
    current.stores.add(store);
    setState({ kind: "ready", store, instance: instance.current++, initialOnion });
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: accept only uses stable setters; Retry deliberately reinitializes the backend.
  useEffect(() => {
    const current: Operation = {
      controller: new AbortController(),
      stores: new Set(),
      busy: false,
    };
    operation.current = current;
    setState({ kind: "loading" });
    setBusy(false);
    setError(null);
    void (async () => {
      try {
        if (project && daemonUrl === undefined) {
          accept(createStandaloneStore(project), current);
          return;
        }
        const base = daemonBaseUrl(daemonUrl ?? DEFAULT_DAEMON_URL);
        if (projectId !== undefined) {
          boundedId(projectId);
          accept(
            await connectDaemonStoreWithSignal(base, projectId, current.controller.signal),
            current,
          );
          return;
        }
        let list: unknown;
        try {
          list = await requestJson(base, current.controller.signal);
        } catch (cause) {
          if (
            daemonUrl !== undefined ||
            current.controller.signal.aborted ||
            !(cause instanceof DaemonUnavailable)
          )
            throw cause;
          accept(createStandaloneStore(createDemoProject()), current);
          return;
        }
        const projects = parseProjectList(list);
        if (!current.controller.signal.aborted) setState({ kind: "choice", base, projects });
      } catch (cause) {
        if (!current.controller.signal.aborted)
          setState({ kind: "error", message: errorMessage(cause) });
      }
    })();
    return () => {
      current.controller.abort();
      for (const store of current.stores) store.close();
      current.stores.clear();
    };
  }, [project, daemonUrl, projectId, attempt]);

  useEffect(() => {
    if (state.kind === "choice" || state.kind === "error") first.current?.focus();
  }, [state]);
  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);

  async function choose(id?: string): Promise<void> {
    const current = operation.current;
    if (!current || current.controller.signal.aborted || current.busy || state.kind !== "choice")
      return;
    current.busy = true;
    setBusy(true);
    setError(null);
    try {
      if (id === undefined) {
        const initial = createProject({ ...createDemoProject(), id: generateId() });
        const message = parseServerMessage(
          await requestJson(state.base, current.controller.signal, serializeProject(initial)),
        );
        if (message.type !== "snapshot") throw new Error("Expected a new shared project snapshot.");
        snapshotProject(message, initial.id);
        id = message.projectId;
      }
      if (current.controller.signal.aborted) return;
      accept(
        await connectDaemonStoreWithSignal(state.base, id, current.controller.signal),
        current,
      );
    } catch (cause) {
      if (!current.controller.signal.aborted)
        setError(`Could not open the shared project. ${errorMessage(cause)}`);
    } finally {
      if (!current.controller.signal.aborted) {
        current.busy = false;
        setBusy(false);
      }
    }
  }

  function offline(): void {
    const current = operation.current;
    if (!current || current.controller.signal.aborted || current.busy) return;
    accept(createStandaloneStore(project ?? createDemoProject()), current);
  }

  async function replaceProject(next: Project, initialOnion = false): Promise<void> {
    const current = operation.current;
    if (!current || current.controller.signal.aborted || current.busy || state.kind !== "ready")
      throw new Error("Wait for the editor to finish opening its project.");
    const previous = state.store;
    const document = previous.getState();
    if (document.status !== "ready" || document.pending)
      throw new Error("Wait for the current project to finish syncing.");
    current.busy = true;
    try {
      let nextStore: DocumentStore;
      if (document.mode === "standalone") nextStore = createStandaloneStore(next);
      else {
        const base = daemonBaseUrl(daemonUrl ?? DEFAULT_DAEMON_URL);
        const signal = current.controller.signal;
        const response = parseServerMessage(
          await requestJson(base, signal, serializeProject(next)),
        );
        if (response.type !== "snapshot") throw new Error("Expected a new shared project.");
        snapshotProject(response, next.id);
        nextStore = await connectDaemonStoreWithSignal(base, next.id, signal);
      }
      if (current.controller.signal.aborted) {
        nextStore.close();
        return;
      }
      accept(nextStore, current, initialOnion);
      current.stores.delete(previous);
      previous.close();
      if (document.mode === "daemon") {
        const url = new URL(window.location.href);
        url.searchParams.set("project", next.id);
        window.history.replaceState(window.history.state, "", url);
      }
    } finally {
      current.busy = false;
    }
  }

  if (state.kind === "ready")
    return (
      <Fragment key={state.instance}>
        {children(state.store, replaceProject, state.initialOnion)}
      </Fragment>
    );
  if (state.kind === "loading")
    return (
      <p className="backend-loading" role="status">
        Checking the local daemon…
      </p>
    );
  return (
    <main className="backend-screen">
      <section className="backend-choice" aria-labelledby={title} aria-busy={busy}>
        <h1 id={title}>
          {state.kind === "error" ? "Connect to your project" : "Open a shared project"}
        </h1>
        <p>
          Shared projects stay in sync with local tools. You can also work offline in this browser.
        </p>
        {(error || state.kind === "error") && (
          <p className="backend-error" role="alert" tabIndex={-1} ref={alert}>
            {error ?? (state.kind === "error" ? state.message : "")}
          </p>
        )}
        {state.kind === "choice" && (
          <>
            {state.projects.length === 0 ? (
              <p>No shared projects yet.</p>
            ) : (
              <ul className="backend-projects" aria-label="Shared projects">
                {state.projects.map((item, index) => (
                  <li key={item.id}>
                    <button
                      ref={index === 0 ? first : undefined}
                      type="button"
                      disabled={busy}
                      {...actionButton("connection", () => {
                        void choose(item.id);
                      })}
                    >
                      {item.name}
                      <span>Revision {item.revision}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="backend-actions">
              <button
                ref={state.projects.length === 0 ? first : undefined}
                type="button"
                disabled={busy}
                {...actionButton("createProject", () => {
                  void choose();
                })}
              >
                {busy ? "Opening shared project…" : "New shared project"}
              </button>
              <button type="button" disabled={busy} {...actionButton("connection", offline)}>
                Work offline
              </button>
            </div>
          </>
        )}
        {state.kind === "error" && (
          <div className="backend-actions">
            <button
              ref={first}
              type="button"
              {...actionButton("connection", () => setAttempt((value) => value + 1))}
            >
              Retry connection
            </button>
            <button type="button" {...actionButton("connection", offline)}>
              Work offline
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
