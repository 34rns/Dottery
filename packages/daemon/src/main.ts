import { parseDaemonArgs } from "./cli.js";
import { defaultConfigPath } from "./config.js";
import { startDaemon } from "./server.js";

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === "--help") {
  console.log("dottery daemon [--host 127.0.0.1] [--port 7433] [--config path] [--origin URL ...]");
} else {
  try {
    const options = parseDaemonArgs(args);
    const handle = await startDaemon(options);
    console.log(`Dottery daemon listening at ${handle.url}`);
    console.log(`Daemon config: ${options.configPath ?? defaultConfigPath()}`);
    const stop = () =>
      void handle.close().then(() => {
        process.exitCode = 0;
      });
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch {
    console.error("Daemon failed to start; check loopback host, port, origins and config.");
    process.exitCode = 1;
  }
}
