export const version = "0.0.0";

export type {
  AckMessage,
  ClientMessage,
  ErrorMessage,
  HistoryState,
  Origin,
  PatchMessage,
  ResyncMessage,
  ServerMessage,
  SnapshotMessage,
} from "./protocol.js";
export { decodeReferenceImage, decodeReferenceSource } from "./reference-image.js";
export type { DaemonHandle, StartDaemonOptions } from "./server.js";
export { startDaemon } from "./server.js";
