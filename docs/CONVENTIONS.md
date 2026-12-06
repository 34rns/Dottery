---
name: pixelforge-conventions
description: Code, documentation, package, and contribution conventions
tags: [pixelforge, conventions, workflow]
updated: 2026-12-06
---
# Conventions

## Scope and source of truth

Follow root `AGENTS.md`, [[HANDOFF]], [[TASKS]], and the active section of [[PROMPT_PACK]]. One prompt is authorized at a time; the user must explicitly advance to the next. Document a new decision before replacing an accepted one in [[DECISIONS]].

## Planned code conventions

- Strict TypeScript and explicit discriminated types at serialization boundaries. Use `unknown` for untrusted input and validated schemas before dispatch.
- `camelCase` for values/functions, `PascalCase` for types/React components, `SCREAMING_SNAKE_CASE` only for true shared constants. Follow the nearest existing file for filenames once code exists.
- Public package APIs come through `src/index.ts`; avoid deep imports between packages. Core cannot import DOM, React, daemon, or MCP code.
- Document integer units and rounding at the algorithm that owns them. Keep commands serializable and do not mutate document state through UI components or transport handlers.
- Prefer standard-library or existing helpers before dependencies. Record material dependency choices and reasons in [[DECISIONS]].
- Co-locate unit tests as `*.test.ts`; keep small ASCII expectations readable. Use fixtures for golden pixels and round trips, not screenshots as a substitute for core assertions.

## Tooling and scripts

P0 has no `package.json`, installed dependencies, or executable app. The following are the **required P1 interfaces**, not commands that work yet:

| Planned command | Purpose |
| --- | --- |
| `pnpm dev` | Start the development web app; evolve to documented daemon orchestration at P17 |
| `pnpm build` | Build all workspace packages and the web app |
| `pnpm test` | Run unit/smoke tests without watch mode |
| `pnpm lint` | Run the chosen Biome or ESLint checks |
| `pnpm typecheck` | Check the workspace with strict TypeScript |
| `pnpm format` | Apply the chosen formatter intentionally |

P1 must pin the package manager/tool versions, document actual script behavior, add the lockfile, and verify all required commands. Do not install tooling to claim P0 tests passed.

## Documentation and commits

- Docs use YAML frontmatter (`name`, `description`, `tags`, `updated`) and related wikilinks. The original prompt text is retained in [[PROMPT_PACK]].
- Keep planned capabilities clearly separate from verified behavior. [[MCP_TOOLS]] becomes the tool contract only as schemas land.
- Append new numbered decisions; prepend session entries below the log heading; overwrite the current handoff at each milestone.
- Commit subjects follow `P<number>: <what>`. Review staged files explicitly before publication and use local Git author configuration if needed rather than changing the user's global identity.
- Never commit tokens, authentication logs, `.env` secrets, build outputs, local Brain notes, absolute machine paths, or personal data. P1 adds a normal `.gitignore`; P0 stages only the reviewed documentation allowlist.

See [[TESTING]] for checks and [[KNOWN_ISSUES]] for tracked limitations.
