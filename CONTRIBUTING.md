# Contributing to Dottery

Use Node 26.12.1 and pnpm 12.26.0 to match CI. Follow the source setup in the [README](README.md) and read [AGENTS.md](AGENTS.md) for the integer-grid and command/history rules. See [tasks](docs/TASKS.md) for current work and the backlog.

1. Open an issue with a small project or exact steps, expected pixels, and the behavior you observed. Keep private artwork and local credentials out of reports.
2. Make a focused change. Route document edits through core commands. Use literal ASCII or byte goldens for behavior that changes pixels.
3. Run `pnpm lint`, `pnpm build`, `pnpm typecheck`, `pnpm test:coverage --maxWorkers=4` and `pnpm --filter @dottery/web test:e2e`. Update [the MCP contract](docs/MCP_TOOLS.md) when changing exposed schemas.
4. Open a pull request describing the behavior change, verification and known limits. Contributions are licensed under the [MIT License](LICENSE).

Participation follows the [code of conduct](CODE_OF_CONDUCT.md).
