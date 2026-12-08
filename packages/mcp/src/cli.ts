import type { McpOptions } from "./server.js";

export function parseMcpArgs(args: readonly string[]): McpOptions {
  const options: McpOptions = {};
  const flags = {
    "--daemon-url": "daemonUrl",
    "--config": "configPath",
    "--name": "clientName",
  } as const;
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (
      !flag ||
      !Object.hasOwn(flags, flag) ||
      value === undefined ||
      !value.trim() ||
      value.startsWith("--")
    )
      throw new Error("Use --daemon-url URL, --config PATH and --name NAME with one value each");
    const key = flags[flag as keyof typeof flags];
    if (options[key] !== undefined) throw new Error(`Duplicate ${flag}; supply it once`);
    options[key] = value;
  }
  return options;
}
