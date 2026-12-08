import type { Project } from "@dottery/core";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { decodeRecoveryRecord, recoveryError } from "./codec.js";
import { type RecoveryAccess, RecoveryContext } from "./context.js";
import { RecoveryDialog } from "./RecoveryDialog.js";
import { parseRecoveryRecord, type RecoveryRecord } from "./record.js";
import {
  assertRecoveryCurrent,
  discardRecoveryRecord,
  type RecoveryExpectation,
  readRecoveryRecord,
  recoveryExpectation,
} from "./storage.js";

export type RecoveryGateProps = { children: (project: Project | undefined) => ReactNode };
type GateState =
  | { kind: "loading" }
  | { kind: "prompt"; expectedId: RecoveryExpectation; record: RecoveryRecord; project: Project }
  | { kind: "error"; message: string; canDiscard: boolean; expectedId: RecoveryExpectation }
  | { kind: "ready"; project: Project | undefined; access: RecoveryAccess };

export function RecoveryGate({ children }: RecoveryGateProps) {
  const [state, setState] = useState<GateState>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0),
    [error, setError] = useState<string | null>(null),
    [busy, setBusy] = useState(false);
  const operation = useRef<AbortController | null>(null);
  const choosing = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: Explicit Retry restarts the startup read.
  useEffect(() => {
    const controller = new AbortController();
    operation.current = controller;
    setState({ kind: "loading" });
    setError(null);
    setBusy(false);
    choosing.current = false;
    void (async () => {
      let read = false,
        expectedId: RecoveryExpectation;
      try {
        const raw = await readRecoveryRecord(controller.signal);
        read = true;
        expectedId = recoveryExpectation(raw);
        if (raw === undefined) {
          if (!controller.signal.aborted)
            setState({
              kind: "ready",
              project: undefined,
              access: { enabled: true, expectedId: undefined },
            });
          return;
        }
        const record = parseRecoveryRecord(raw);
        const project = await decodeRecoveryRecord(record, controller.signal);
        if (!controller.signal.aborted) setState({ kind: "prompt", record, project, expectedId });
      } catch (cause) {
        if (!controller.signal.aborted)
          setState({
            kind: "error",
            message: `Could not read recovery. ${recoveryError(cause)}`,
            canDiscard: read,
            expectedId,
          });
      }
    })();
    return () => {
      controller.abort();
    };
  }, [attempt]);

  async function choose(restore: boolean) {
    if (choosing.current || (state.kind !== "prompt" && state.kind !== "error")) return;
    choosing.current = true;
    setBusy(true);
    setError(null);
    const controller = operation.current;
    if (!controller || controller.signal.aborted) return;
    try {
      if (restore) await assertRecoveryCurrent(state.expectedId, controller.signal);
      else await discardRecoveryRecord(state.expectedId, controller.signal);
      if (!controller.signal.aborted)
        setState({
          kind: "ready",
          project: restore && state.kind === "prompt" ? state.project : undefined,
          access: { enabled: true, expectedId: restore ? state.expectedId : undefined },
        });
    } catch (cause) {
      if (!controller.signal.aborted)
        setError(`Could not ${restore ? "restore" : "discard"} recovery. ${recoveryError(cause)}`);
    } finally {
      choosing.current = false;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  if (state.kind === "ready")
    return (
      <RecoveryContext.Provider value={state.access}>
        {children(state.project)}
      </RecoveryContext.Provider>
    );
  if (state.kind === "loading")
    return (
      <p className="recovery-loading" role="status">
        Checking browser recovery…
      </p>
    );
  return (
    <RecoveryDialog
      record={state.kind === "prompt" ? state.record : undefined}
      error={error ?? (state.kind === "error" ? state.message : null)}
      busy={busy}
      canDiscard={state.kind === "prompt" || state.canDiscard}
      onRestore={() => {
        void choose(true);
      }}
      onDiscard={() => {
        void choose(false);
      }}
      onRetry={() => setAttempt((old) => old + 1)}
      onContinue={() =>
        setState({
          kind: "ready",
          project: undefined,
          access: { enabled: false, expectedId: undefined },
        })
      }
    />
  );
}
