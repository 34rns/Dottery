import type { Project } from "@dottery/core";
import { useContext, useEffect, useLayoutEffect, useRef } from "react";
import { encodeRecoveryRecord, recoveryError } from "./codec.js";
import { type RecoveryAccess, RecoveryContext } from "./context.js";
import { validateRecoveryInterval } from "./record.js";
import { RecoveryConflictError, writeRecoveryRecord } from "./storage.js";

export type RecoveryAutosaveOptions = {
  project: Project;
  revision: number;
  getPersistedProject?: ((revision: number) => Project | undefined) | undefined;
  intervalSeconds: number;
  onError: (message: string) => void;
};

export function useRecoveryAutosave({
  project,
  revision,
  getPersistedProject,
  intervalSeconds,
  onError,
}: RecoveryAutosaveOptions): void {
  const context = useContext(RecoveryContext);
  // Without a gate, writes still require an empty slot and cannot replace an unanswered file.
  const standalone = useRef<RecoveryAccess>({ enabled: true, expectedId: undefined });
  const access = context ?? standalone.current;
  const latest = useRef({ project, revision, getPersistedProject, onError });
  const saved = useRef({ project, revision });
  const pending = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    if (latest.current.project !== project || latest.current.revision !== revision)
      pending.current?.abort();
    latest.current = { project, revision, getPersistedProject, onError };
  }, [project, revision, getPersistedProject, onError]);

  useEffect(() => {
    let interval: number;
    try {
      interval = validateRecoveryInterval(intervalSeconds);
    } catch (cause) {
      latest.current.onError(recoveryError(cause));
      return;
    }
    if (!interval || !access.enabled) return;
    let active = true;
    const timer = setInterval(() => {
      void save();
    }, interval * 1000);
    async function save() {
      const captured = latest.current;
      if (
        pending.current ||
        !access.enabled ||
        (saved.current.project === captured.project && saved.current.revision === captured.revision)
      )
        return;
      const controller = new AbortController();
      pending.current = controller;
      try {
        const persisted = captured.getPersistedProject
          ? captured.getPersistedProject(captured.revision)
          : captured.project;
        if (!persisted) return;
        const record = await encodeRecoveryRecord(persisted, captured.revision, controller.signal);
        if (
          !active ||
          latest.current.project !== captured.project ||
          latest.current.revision !== captured.revision
        )
          return;
        await writeRecoveryRecord(record, access.expectedId, controller.signal);
        access.expectedId = record.id;
        if (active && !controller.signal.aborted) saved.current = captured;
      } catch (cause) {
        if (active && !controller.signal.aborted) {
          if (cause instanceof RecoveryConflictError) access.enabled = false;
          latest.current.onError(
            `Could not save recovery. ${recoveryError(cause)} The previous recovery file was kept. Use Save project for a native download.`,
          );
        }
      } finally {
        if (pending.current === controller) pending.current = null;
      }
    }
    return () => {
      active = false;
      clearInterval(timer);
      pending.current?.abort();
    };
  }, [intervalSeconds, access]);
}
