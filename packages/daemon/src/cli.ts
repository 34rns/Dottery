import { validateHost, validateOrigins } from "./config.js";
import type { StartDaemonOptions } from "./server.js";

export function parseDaemonArgs(args: readonly string[]): StartDaemonOptions {
  const options: StartDaemonOptions = { watchInbox: true };
  const origins: string[] = [];
  const seen = new Set<string>();
  if (args.length > 128) throw new Error("Too many daemon arguments");
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const value = args[index + 1];
    if (!flag || !["--host", "--port", "--config", "--origin"].includes(flag))
      throw new Error("Unknown daemon argument");
    if (!value || value.length > 4096 || value.startsWith("--"))
      throw new Error(`Missing or invalid ${flag} value`);
    if (flag !== "--origin" && seen.has(flag)) throw new Error(`Duplicate ${flag}`);
    seen.add(flag);
    if (flag === "--host") options.host = validateHost(value);
    else if (flag === "--config") options.configPath = value;
    else if (flag === "--origin") origins.push(value);
    else {
      if (!/^\d{1,5}$/.test(value) || Number(value) > 65535) throw new Error("Invalid --port");
      options.port = Number(value);
    }
  }
  if (origins.length) options.allowedOrigins = validateOrigins(origins);
  return options;
}
