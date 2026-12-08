import { resolve } from "node:path";
import { refImageSchema } from "@dottery/core";
import type { SnapshotMessage } from "@dottery/daemon";
import { DaemonClient, MAX_INBOX_BYTES, MAX_INTAKE_RESULT_BYTES } from "@dottery/daemon/client";

const refsHelp =
  "Usage: dottery refs add <file> --project ID --sprite ID [--daemon-url URL] [--config PATH]\n";
const inboxHelp = "Usage: dottery inbox list [--daemon-url URL] [--config PATH]\n";
export const daemonActionsHelp = `${refsHelp}${inboxHelp}`;

export async function runDaemonAction(args: readonly string[]): Promise<string> {
  const [group, action] = args;
  if (group !== "refs" && group !== "inbox") throw new Error(daemonActionsHelp);
  const isReference = group === "refs";
  const help = isReference ? refsHelp : inboxHelp;
  if (action === "--help") return help;
  if (action !== (isReference ? "add" : "list")) throw new Error(help);
  if (args.includes("--help", 2)) return help;
  const file = isReference ? args[2] : undefined;
  if (isReference && (!file || file.startsWith("--"))) throw new Error(help);

  const allowed = ["--daemon-url", "--config"];
  if (isReference) allowed.push("--project", "--sprite");
  const flags = new Map<string, string>();
  for (let i = isReference ? 3 : 2; i < args.length; i += 2) {
    const flag = args[i];
    const value = args[i + 1];
    if (!flag || !allowed.includes(flag)) throw new Error(help);
    if (flags.has(flag)) throw new Error(`Duplicate flag: ${flag}`);
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${flag}`);
    flags.set(flag, value);
  }
  const options = { daemonUrl: flags.get("--daemon-url"), configPath: flags.get("--config") };
  if (file === undefined) {
    const client = await DaemonClient.connect(options);
    return `${JSON.stringify(await client.json("/api/inbox", undefined, MAX_INBOX_BYTES))}\n`;
  }

  const id = refImageSchema.shape.id;
  const project = id.safeParse(flags.get("--project"));
  if (!project.success) throw new Error("--project requires a valid project ID");
  const sprite = id.safeParse(flags.get("--sprite"));
  if (!sprite.success) throw new Error("--sprite requires a valid sprite ID");
  const path = resolve(file);
  const route = `/api/projects/${encodeURIComponent(project.data)}`;
  const client = await DaemonClient.connect(options);
  const snapshot = (await client.json(route)) as Partial<SnapshotMessage> | null;
  if (
    snapshot?.type !== "snapshot" ||
    snapshot.projectId !== project.data ||
    typeof snapshot.snapshot !== "string" ||
    typeof snapshot.revision !== "number" ||
    !Number.isSafeInteger(snapshot.revision) ||
    snapshot.revision < 0
  )
    throw new Error("Daemon returned an invalid project snapshot; reference was not added");
  const result = await client.json(
    `${route}/references/file`,
    { path, spriteId: sprite.data, expectedRevision: snapshot.revision },
    MAX_INTAKE_RESULT_BYTES,
  );
  return `${JSON.stringify(result)}\n`;
}
