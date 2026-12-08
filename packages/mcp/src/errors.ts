import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export function compactToolError(origin: string, message: string): CallToolResult {
  let error = message;
  try {
    const value = JSON.parse(message) as { error?: unknown };
    if (typeof value?.error === "string") error = value.error;
  } catch {
    /* SDK validation failures are plain text. */
  }
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({
          origin,
          error: error.slice(0, 512),
          hint: "Fix the input or inspect current state before retrying. No automatic replay.",
        }),
      },
    ],
  };
}
