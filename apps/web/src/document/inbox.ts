export type InboxItem = { id: string; name: string; size: number };
export type InboxMode = "asReference" | "asSprite";
export type InboxAdoption = { spriteId: string; referenceId?: string; revision: number };
export type InboxConnection = {
  list(signal: AbortSignal): Promise<InboxItem[]>;
  adopt(
    itemId: string,
    spriteId: string,
    mode: InboxMode,
    expectedRevision: number,
    signal: AbortSignal,
  ): Promise<InboxAdoption>;
};

const MAX_INBOX_REPLY_BYTES = 256 * 1024;

const isId = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= 128;

function isInboxItem(value: unknown): value is InboxItem {
  if (!value || typeof value !== "object") return false;
  const { id, name, size } = value as Partial<InboxItem>;
  return (
    isId(id) &&
    typeof name === "string" &&
    name.length > 0 &&
    name.length <= 256 &&
    typeof size === "number" &&
    Number.isSafeInteger(size) &&
    size > 0 &&
    size <= 16 * 1024 * 1024
  );
}

async function inboxJson(response: Response): Promise<unknown> {
  if (!response.body) throw new Error("Missing Inbox response.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let json = "";
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > MAX_INBOX_REPLY_BYTES) throw new Error("The Inbox reply exceeds its size limit.");
      json += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(json + decoder.decode());
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

export function createInboxConnection(base: string, projectId: string): InboxConnection {
  const request = (route: string, signal: AbortSignal, body?: unknown) =>
    fetch(`${base}${route}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      redirect: "error",
      ...(body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
    });
  return {
    async list(signal) {
      const response = await request("/api/inbox", signal);
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("The daemon Inbox is unavailable.");
      }
      const responseData = await inboxJson(response);
      const items = (responseData as { items?: unknown } | null)?.items;
      if (!Array.isArray(items) || items.length > 128 || !items.every(isInboxItem))
        throw new Error("The daemon returned an invalid Inbox listing.");
      return items;
    },
    async adopt(itemId, spriteId, mode, expectedRevision, signal) {
      const uncertain = "The Inbox reply was lost. Check the shared project before adopting again.";
      const response = await request(
        `/api/projects/${encodeURIComponent(projectId)}/inbox/adopt`,
        signal,
        {
          spriteId,
          itemId,
          mode,
          expectedRevision,
        },
      ).catch(() => {
        throw new Error(uncertain);
      });
      if (!response.ok) {
        const reply = (await inboxJson(response).catch(() => null)) as { error?: unknown } | null;
        if (response.status === 409)
          throw new Error("The project or Inbox changed. Check it and try again.");
        if (response.status >= 500) throw new Error(uncertain);
        throw new Error(
          typeof reply?.error === "string"
            ? reply.error.slice(0, 512)
            : "The Inbox item could not be adopted.",
        );
      }
      const adopted = (await inboxJson(response).catch(
        () => null,
      )) as Partial<InboxAdoption> | null;
      const referenceId = adopted?.referenceId;
      if (
        !isId(adopted?.spriteId) ||
        adopted.revision !== expectedRevision + 1 ||
        (mode === "asReference"
          ? !isId(referenceId) || adopted.spriteId !== spriteId
          : referenceId !== undefined)
      )
        throw new Error(uncertain);
      return {
        spriteId: adopted.spriteId,
        revision: adopted.revision,
        ...(referenceId === undefined ? {} : { referenceId }),
      };
    },
  };
}
