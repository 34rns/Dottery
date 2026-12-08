import { decodeNative, encodeNative } from "@dottery/core/formats";
import type { NativeRecoveryRequest } from "./codec.js";
import { MAX_RECOVERY_BYTES } from "./record.js";

const scope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<NativeRecoveryRequest>) => void) | null;
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
};

scope.onmessage = async ({ data }) => {
  try {
    if (data.kind === "encode") {
      const bytes = encodeNative(data.project);
      if (bytes.byteLength > MAX_RECOVERY_BYTES)
        throw new Error("Native recovery file exceeds 128 MiB.");
      scope.postMessage({ ok: true, value: bytes }, [bytes.buffer as ArrayBuffer]);
    } else {
      if (
        !(data.file instanceof Blob) ||
        data.file.size === 0 ||
        data.file.size > MAX_RECOVERY_BYTES
      )
        throw new Error("Native recovery file exceeds bounds.");
      const project = decodeNative(new Uint8Array(await data.file.arrayBuffer()));
      scope.postMessage({ ok: true, value: project });
    }
  } catch (cause) {
    scope.postMessage({
      ok: false,
      error: (cause instanceof Error ? cause.message : "Native recovery failed.").slice(0, 1000),
    });
  }
};
