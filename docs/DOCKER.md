# Headless daemon in Docker

Use Docker with a Linux container engine and the Compose plugin. From the repository root:

```sh
docker compose config --quiet
docker compose up --build --wait
docker compose exec -T daemon dottery doctor --daemon-port 0
```

The daemon opens the bundled sample and listens on `127.0.0.1:7433` **inside** the container. The image runs as the `node` user. Compose does not map the port to the host. Run the CLI or MCP bridge in the container so they share the daemon's loopback interface and auth config.

## Working with your files

The named `projects` volume is mounted at `/projects`. To render one frame from a native file:

```sh
docker compose cp my-art.dottery daemon:/projects/my-art.dottery
docker compose exec -T daemon dottery render /projects/my-art.dottery --out /projects/frame.png
docker compose cp daemon:/projects/frame.png ./frame.png
```

To start a shared headless session with the file, replace `--sample` in the service's `command` with `--project`, `/projects/my-art.dottery`, and restart the service using `docker compose up -d`. Save shared project changes via MCP into `/projects` and copy files out before deleting any volume.

## Connect an MCP client

Set the client's stdio program to `docker` and the arguments to:

```json
["compose", "-f", "/absolute/path/to/Dottery/docker-compose.yml", "exec", "-T", "daemon", "dottery", "mcp", "--name", "container-assistant"]
```

The `-T` flag keeps the MCP protocol on plain stdio. The config volume stores the daemon token under `/home/node/.config/dottery/daemon.json`. The Inbox volume is mounted at `/home/node/Dottery/inbox`; copy a reference image there or provide it through the MCP tool. Files and tool paths are container-relative. Run `docker compose down` to stop the service and keep the volumes.

The Dockerfile uses the pinned Node 26.12.1 Debian image. See the [release verification record](RELEASING.md#local-dry-run) for the local Compose and container test boundary.
