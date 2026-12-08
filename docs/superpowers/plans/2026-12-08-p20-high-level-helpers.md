---
name: dottery-p20-high-level-helpers
description: Deterministic command-backed drawing, animation, imports and templates
tags: [dottery, plan, p20]
updated: 2026-12-08
---
# P20 high-level helpers

## Goal and authorization

Implement all P20 helpers from [[PROMPT_PACK]], then verify/review/publish before P21. D-054 already authorizes the remaining prompts in order. P19 code8acf363 and receipt3e89c2f are published with exact local/remote/GitHub equality and a clean tree; fresh startup1953tests/89files passes. No paid services, external image generation or global client settings.

## Design

Add a headless `@dottery/core/helpers` subpath. Editing builders accept a validated Project, explicit CelTarget and a strict discriminated operation, returning `{command,summary}`. Commands are existing leaf descriptors or one Batch; builders never mutate the supplied project. MCP only translates arguments/colors/files and forwards the descriptor through its existing conditional edit/staging path. Read-only reports, onion images and sheets add no history.

Reuse raster/selection/transform, palette matching, PNG/native/sheet formats, compositor and structure commands. Pure raster intermediates may be owned mutable buffers; all document writes remain commands. Generated IDs must derive from caller-supplied explicit IDs. No clock, random values or filesystem reads belong in core helpers. Geometry stays integer; any normalized shading/preset math has explicit final integer rounding.

Guide layers need a minimal optional `isGuide:boolean` model field: omitted means ordinary artwork. Artwork export preparation hides guide layers even if visible or selected; native snapshots/files preserve them. The editor can display guide layers through the existing compositor and layers panel. No new UI component is required. Existing Layer/SetLayerProperties validation and serialization carry the optional field without a schema-version bump.

## Planned public interfaces

- `HelperEdit = {command:CommandData,summary:Record<string,unknown>}`.
- `buildPaintHelper(project,target,operation):HelperEdit` and `checkJaggies(project,target,limit?):{count,points,truncated}`. Operation discriminants use the MCP names: outline, shade_from_light, apply_ramp, dither_region, mirror_region, recolor, clean_orphans. Colors are raw PixelColor in core. Optional `region:Rect` and `selection:SerializedSelection` use cel-local coordinates/dimensions.
- `buildAnimationHelper(project,target,operation):HelperEdit`: duplicate_and_shift, tween_positions, bounce_squash_stretch, walk_cycle_scaffold, generate_idle_bob. New frames append; endpoints/source frames are explicit and preserved. Missing/stale source targets reject. Presets are offset/shape scaffolds, not generated character poses.
- `buildImportHelper(project,target,image,options):HelperEdit`, `buildTraceHelper(project,target):HelperEdit`, `buildTemplateHelper(project,options):HelperEdit`, `buildPlaceSpriteHelper(project,target,options):HelperEdit` in the assets module. PNG fit uses nearest sampling; indexed/quantized imports match the existing palette. Templates use16/32/64sizes and character/tile/icon/ui-button kinds, with blank artwork and visible non-exporting guides.
- Parent owns a small shared `helpers/internal.ts` for HelperEdit, explicit target resolution, blank targets and net SetPixels descriptors. No helper bypasses History locks or linked ownership.

## Planned MCP tools

The42existing tools remain. Add19strict tools: outline, shade_from_light, apply_ramp, dither_region, mirror_region, recolor, clean_orphans, check_jaggies, duplicate_and_shift, tween_positions, bounce_squash_stretch, walk_cycle_scaffold, generate_idle_bob, render_onion_skin, import_image, trace_to_palette, generate_template, place_sprite, create_spritesheet_from_tags. Final schemas/defaults/caps will be recorded from the implementation in [[MCP_TOOLS]].

Reports/images/exports are read-only. Every editing helper returns a compact summary and one undo step, including inside an existing detached MCP batch. Inputs remain explicit; no browser-local selection or hidden layer fallback is assumed. Imported paths are explicit local reads with byte caps; base64 is validated. Sheet-from-tags reuses by-tag export. Image output retains existing MCP256KiB/1MiBcaps.

## Ownership and execution

- Parent: shared helpers/internal.ts and barrel, manifests/aliases, guide command/schema integration if needed outside the assets worker's scope, MCP registration/integration tests, docs and publication.
- Paint worker: helpers/paint.ts and paint.test.ts only.
- Animation worker: helpers/animation.ts and animation.test.ts only.
- Assets worker: helpers/assets.ts and assets.test.ts; optional guide model/export implementation and tests in explicitly assigned model/structure/formats files. Do not edit shared helper/barrel/manifests/MCP/docs.

## Verification

- [x] Core paint: literal RGBA/indexed/alpha goldens, region/mask behavior, transparency, malformed colors/geometry, limits, deterministic output and no source mutation; History one Undo restores exact snapshots.
- [x] Core animation: integer offsets/dimensions/timing, key endpoints, missing/linked/locked targets, append and byte/work bounds, deterministic presets and one-step Undo. Review repair adds observable two-frame motion.
- [x] Core assets: exact nearest fitting/palette conversion, blank templates/visible guides excluded from artwork PNG/sheet/GIF while retained natively, scene offsets, collisions/locks and one-step Undo.
- [x] MCP: all19tools discovered/strict; actual SDK/real daemon editing, staged reads, reports and images, native files/base64, concurrent revision rejection, output caps and one-step Undo.
- [x] Full lint/native typechecks/tests/build, relevant browser regression and built/installed-client acceptance; whole-source review findings repaired. An attempted independent postrepair rereview could not start because provider access failed; see [[TESTING]].
- [ ] Documentation contract/audit, reviewed staging/publication, exact SHA/clean boundary, then P21.

Related: [[HANDOFF]], [[TASKS]], [[DECISIONS]], [[MCP_TOOLS]], [[TESTING]].
