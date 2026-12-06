---
name: pixelforge-mcp-tools
description: Planned MCP contract and staged validation requirements
tags: [pixelforge, mcp, contract]
updated: 2026-12-06
---
# MCP tools

**Planned contract only. No MCP server, schemas, commands, or usable client configuration exist at P0.** P18 implements and documents exact names/inputs/outputs with SDK integration tests; P19-P21 extend them. Do not install this note as if it were a working server.

## Invariants

- Coordinates are integers, top-left origin, x right/y down. External geometry, colors, layer/frame references, dimensions, and sizes are validated before mutation.
- MCP is a stdio bridge to the local daemon. Core commands own pixel logic. Standard output is protocol-only; diagnostics go to stderr.
- Every edit has an `ai:<client-name>` origin and an undoable patch. Labeled batches produce one undo step and return a compact change/revision summary.
- Errors identify the invalid field or stale reference and explain how to recover. Previews and batches have explicit size caps.

## Delivery map

| Prompt | Planned tool families | Required evidence |
| --- | --- | --- |
| P18 | Project list/open/create/save/info; pixel/line/rectangle/ellipse/polyline/fill/clear; layers/frames/tags; palettes; history/batches; PNG/sheet/GIF export | Exact Zod schemas, successful/error examples, `apply_operations` batching, SDK client against a real test daemon |
| P19 | Render preview, ASCII region read/write, revision diffs, bounds/color/symmetry measurements, filmstrip | Exact pixels and labels, text round trips, deterministic results, image/context limits |
| P20 | Outline/shading/ramps/dither/mirror/recolor/cleanup; animation helpers; quantized image import; guide templates; sprite placement | Helpers composed only from core commands, each undoable as one step, deterministic tests |
| P21 | Drawing/repair/animation prompts, playbook and current-palette resources | Resource/prompt registration tests and a ready-to-use instruction file |

## Contract format when implemented

For each tool, document: name, purpose for an AI, exact input schema/units/defaults, response shape/revision, one runnable example, possible errors, origin handling, and undo/batch behavior. Keep this file synchronized with code; P24 audits exact agreement.

Client setup snippets for Claude Desktop, Claude Code, and OpenCode must use the real build/entry points at P18. They are deliberately absent until those entry points exist.

Related: [[AI_PLAYBOOK]], [[ARCHITECTURE]], [[DECISIONS]], [[TESTING]].
