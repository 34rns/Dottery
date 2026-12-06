# PixelForge

A local pixel art editor designed for both manual editing and AI control through MCP. Both interfaces will edit the same live document with precise integer pixels and undoable commands.

**Status: Prompt 0, documentation bootstrap. No application code or runnable editor exists yet.**

The implementation will proceed through the included [prompt pack](docs/PROMPT_PACK.md), one prompt at a time. Each prompt must finish and be verified before the project owner authorizes the next.

- [Project brief and planned features](docs/PROJECT_BRIEF.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Task checklist](docs/TASKS.md)
- [Current handoff](docs/HANDOFF.md)
- [Recorded decisions](docs/DECISIONS.md)
- [Agent instructions](AGENTS.md)

The planned stack is TypeScript, pnpm workspaces, React, Canvas 2D, a local Node daemon, and an MCP stdio bridge. Package scaffolding starts at P1. Installation instructions will be added when there is something to run.

Licensing is provisional: MIT is the intended choice and will be finalized with a valid license file during the planned licensing work. No release or completed feature set is claimed by this bootstrap.
