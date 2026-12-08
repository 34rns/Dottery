import { createContext } from "react";
import type { RecoveryExpectation } from "./storage.js";

export type RecoveryAccess = { enabled: boolean; expectedId: RecoveryExpectation };
export const RecoveryContext = createContext<RecoveryAccess | null>(null);
