import type { AiReviewAction, AiReviewState } from "@dottery/core";
import { readAiReview, readBoundedJson } from "./protocol.js";

type AiEditorAction =
  | Extract<AiReviewAction, { type: "configure" | "stop" | "resume" | "decide" | "restore" }>
  | { type: "decide"; id: string; accept: boolean };

export type AiReviewView = {
  available: boolean;
  connected: boolean;
  review: AiReviewState | null;
  readError: string | null;
  actionError: string | null;
  proposalError: string | null;
  stopError: string | null;
  pending: boolean;
  stopping: boolean;
};

export interface AiReviewConnection {
  getState(): AiReviewView;
  subscribe(listener: () => void): () => void;
  refresh(): void;
  send(action: AiEditorAction): Promise<void>;
}

type Refresh = { promise: Promise<void>; resolve: () => void };
type Session = {
  controller: AbortController;
  loading: boolean;
  queued?: Refresh;
  timer?: ReturnType<typeof setTimeout>;
};

const refreshDelay = 120;
const stopUnconfirmed = "Could not confirm that AI stopped. Try STOP AI again.";

export function createAiReviewConnection(base: string, projectId: string) {
  const projectRoute = `${base}/api/projects/${encodeURIComponent(projectId)}`;
  const route = `${projectRoute}/ai`;
  let session: Session | undefined;
  let view: AiReviewView = {
    available: false,
    connected: false,
    review: null,
    readError: null,
    actionError: null,
    proposalError: null,
    stopError: null,
    pending: false,
    stopping: false,
  };
  const listeners = new Set<() => void>();

  function update(changes: Partial<AiReviewView>) {
    view = { ...view, ...changes };
    for (const listener of [...listeners]) listener();
  }

  function request(current: Session, action?: AiEditorAction) {
    const stop = action?.type === "stop";
    const proposal = action?.type === "decide" && "accept" in action;
    return fetch(proposal ? `${projectRoute}/proposals` : stop ? `${route}/stop` : route, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([current.controller.signal, AbortSignal.timeout(10_000)]),
      ...(action
        ? {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(
              stop
                ? {}
                : action.type === "resume"
                  ? { ...action, expectedEpoch: view.review?.epoch }
                  : action,
            ),
          }
        : {}),
    });
  }

  async function load(current: Session, job: Refresh) {
    delete current.queued;
    delete current.timer;
    current.loading = true;
    try {
      const response = await request(current);
      if (!response.ok) {
        await response.body?.cancel();
        // Older editor daemons did not expose the review route.
        if (response.status === 404) {
          if (session === current) update({ available: false, review: null });
          return;
        }
        throw new Error(`AI review returned ${response.status}.`);
      }
      const review = await readAiReview(response);
      if (session === current)
        update({
          available: true,
          review,
          readError: null,
          ...(view.review?.proposal?.id !== review.proposal?.id ? { proposalError: null } : {}),
          ...(review.stopped ? { stopError: null } : {}),
        });
    } catch {
      if (session === current) update({ readError: "Could not load AI review. Try again." });
    } finally {
      current.loading = false;
      job.resolve();
      if (session === current && current.queued) void refresh(current);
    }
  }

  function refresh(current: Session, delay = refreshDelay): Promise<void> {
    if (!current.queued) {
      let resolve = () => {};
      const promise = new Promise<void>((finish) => {
        resolve = finish;
      });
      current.queued = { promise, resolve };
    }
    const job = current.queued;
    if (!current.loading && current.timer === undefined)
      current.timer = setTimeout(() => void load(current, job), delay);
    return job.promise;
  }

  function invalidate(): void {
    if (session && view.available) void refresh(session);
  }

  const connection: AiReviewConnection = {
    getState: () => view,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    refresh: invalidate,
    async send(action) {
      const current = session;
      const stop = action.type === "stop";
      const proposal = action.type === "decide" && "accept" in action;
      if (!current || !view.available) return;
      if (stop ? view.stopping : view.pending || view.stopping || !view.review || view.readError)
        return;
      const errorField = stop ? "stopError" : proposal ? "proposalError" : "actionError";
      update({ [stop ? "stopping" : "pending"]: true, [errorField]: null });
      const unconfirmed = stop
        ? stopUnconfirmed
        : "Could not confirm the AI review action. Check the current state before trying again.";
      let error: string | null = null;
      try {
        const response = await request(current, action);
        if (response.ok) {
          await response.body?.cancel();
        } else {
          const reply = (await readBoundedJson(response, 8192, "AI review error").catch(
            () => null,
          )) as { error?: unknown } | null;
          error =
            typeof reply?.error === "string" && reply.error.trim()
              ? reply.error.slice(0, 512)
              : unconfirmed;
        }
      } catch {
        error = unconfirmed;
      }
      if (session !== current) return;
      if (error) update({ [errorField]: error });
      // A read started before the request finished cannot confirm its result.
      await refresh(current, 0);
      if (session === current) update(stop ? { stopping: false } : { pending: false });
    },
  };

  return {
    connection,
    invalidate,
    connect(supported: boolean) {
      if (!supported) {
        if (view.available) update({ available: false });
        return;
      }
      if (session) {
        invalidate();
        return;
      }
      session = { controller: new AbortController(), loading: false };
      update({
        available: true,
        connected: true,
        review: null,
        readError: null,
        proposalError: null,
      });
      void refresh(session, 0);
    },
    disconnect() {
      if (!session) return;
      const current = session;
      session = undefined;
      clearTimeout(current.timer);
      current.queued?.resolve();
      current.controller.abort();
      update({
        connected: false,
        pending: false,
        stopping: false,
        ...(view.stopping ? { stopError: stopUnconfirmed } : {}),
      });
    },
  };
}
