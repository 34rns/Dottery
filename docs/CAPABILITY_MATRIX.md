---
name: dottery-controls-capability-matrix
description: Editor and MCP action correspondence with document and view boundaries
tags: [dottery, mcp, editor, parity]
updated: 2026-12-09
---
# Editor and MCP capability matrix

Dottery has no chat box. Connect your AI app to the local MCP server. `dottery_get_capabilities` returns the current tool inventory, command types and exact limits. [[MCP_TOOLS]] contains the wire schemas and examples. The web editor uses the same core commands for artwork, and keeps viewport and tool state outside the native document.

**Named** uses a dedicated MCP tool; the table omits the `dottery_` prefix. **Raw** uses an explicit leaf descriptor with `dottery_apply_operations`. **View** targets a connected editor without changing the artwork revision. **File transfer** passes equivalent content through MCP instead of a browser file chooser or download prompt.

The central registry is `apps/web/src/actions/registry.ts`. It covers actionable buttons, menu controls, the AI review controls, and all 51 remappable shortcuts. `apps/web/src/actions/parity.test.ts` checks named actions against live SDK discovery and raw actions against the advertised leaf descriptors, with explicit browser-local exceptions.

| Editor control | MCP or core path | Mode and scope |
| --- | --- | --- |
| New, Open, Save, projects and active sprite inspection | `create_project`, `create_sprite`, `open_project`, `save_project`, `list_projects`, `get_sprite_info` | Named. Native file transfer, explicit project and sprite IDs. |
| New sprite dimensions, indexed/RGBA, template guide and colors | `create_sprite`, `generate_template`, `set_palette` or `AddSprite`, `SetPalette` | Named / Raw. Guide layers are editable and do not export. |
| Pencil, line, rectangle, ellipse, fill, eraser and polylines | `set_pixels`, `draw_line`, `draw_rect`, `draw_ellipse`, `flood_fill`, `clear_region`, `draw_polyline` or `SetPixels`, `DrawLine`, `DrawRect`, `DrawEllipse`, `FloodFill`, `ClearRegion` | Named / Raw. Integer cel-local drawing. Gradient and exact pixel strokes can be supplied as core pixel commands. |
| Pick color, inspect channels, foreground/background, brush size/shape/pressure, pixel-perfect, fill/tolerance, filled shapes | `get_region_text`, `get_pixels_raw`, `get_palette`, `set_active_tool`, `set_tool_options`; raw `DrawLine.options` and explicit `SetPixels` | Named / View / Raw. View settings affect browser tools; protocol paint calls use their explicit inputs. |
| Symmetry axes, radial count, tiled drawing, dither and shade | `set_tool_options`, `dither_region`, `shade_from_light`; `context.symmetry` and `context.tile` on supported raw paint commands | View / Named / Raw. Doubled axes preserve half-grid symmetry. |
| Select all, marquee, ellipse, lasso, wand, color range, combine, invert, clear, and move marquee | `select`; packed selection masks in raw draw context | Named / View / Raw. Explicit image-layer target and frame. |
| Flip, quarter turns, Rotsprite, integer scale, shift/wrap, clear, crop and trim | `transform`, `select`, `clear_region`; raw `Transform`, `ScaleSprite`, `ResizeCanvas`, `TrimSprite`, `ClearRegion` | Named / Raw. Cel-local transforms and whole-sprite canvas edits have separate commands. |
| Copy, cut, paste, paste as layer or sprite | `clipboard_copy`, `clipboard_cut`, `clipboard_paste`; raw `PasteBuffer`, `AddLayer`, `SetCel`, `AddSprite` | Named / Raw. Each MCP connection has an internal clipboard. |
| Add/group/delete/rename/reorder layers; opacity, blend, visibility, lock, guide | `add_layer`, `remove_layer`, `rename_layer`, `set_layer_props`; raw `AddLayer`, `RemoveLayer`, `RenameLayer`, `ReorderLayer`, `SetLayerProperties` | Named / Raw. Stable layer IDs, group ancestry and locks. |
| Duplicate, merge, flatten layers; canvas dimensions/grid properties | `AddLayer` / `SetCel` batch, `MergeDown`, `Flatten`, `ResizeCanvas`, `ScaleSprite`, `SetSpriteProperties` | Raw. Protected/guide combinations keep core validation. |
| Add, duplicate, delete, reorder, reverse, tween and ping-pong frames; duration/FPS | `add_frame`, `duplicate_frame`, `set_frame_duration`; raw `AddFrame`, `DuplicateFrame`, `RemoveFrame`, `MoveFrame`, `SetCel`, `SetFrameDuration` | Named / Raw. Combine frame, cel and timing changes in one undoable batch. |
| Choose a frame/layer for artwork; add/link/unlink/delete/move cel or tilemap | `set_active_target`; raw `SetCel`, `LinkCel`, `UnlinkCel`, `DeleteCel`, `MoveCel`, `SetTilemap` | View / Raw. An empty frame may be selected. Drawing still requires its exact cel. |
| Tags, inclusive frame ranges, repeat and direction | `create_tag`, raw `CreateTag`, `EditTag`, `DeleteTag` | Named / Raw. Metadata only. |
| Quick starts and editable pose, timing and onion defaults | `animation_quick_start`, `set_onion_skin`; raw frame/cel/tag batch | Named / View. Editable prepared poses. |
| Play/pause/scrub, loop/speed/tag, and preview | `timeline_play`, `timeline_pause`, `timeline_scrub`, `set_timeline_options`, `render_preview`, `render_filmstrip`, `render_onion_skin` | View / Named. Preview bytes are independent of artwork commits. |
| Zoom in/out, zoom fit/actual size, pan, pixel grid and integer guide grid | `set_zoom`, `fit_canvas`, `pan_view`, `set_grid` | View. Fit uses the browser viewport; guide offsets accept the full ±1,000,000 pixel range. |
| Reference chooser/drop, list, select/source, transforms, stacking, opacity, visibility, lock | `add_reference`, `list_references`, `get_reference_info`, `update_reference`, `remove_reference`; raw `LockReference`, `ReorderReferences`, `ReplaceReferenceAsset` | Named / Raw / File transfer. Original asset lifetime is separate from raster art. |
| Reference checks, pixelate, draft, trace, grid, palettes, overlay and Inbox | `render_reference_compare`, `compare_to_reference`, `reference_palette`, `reference_pixelate`, `plan_from_reference`, `list_inbox`, `adopt_inbox_item`, `show_references`; raw `AddLayer`, `SetCel`, `SetSpriteProperties` | Named / View / Raw. Comparison and analysis are read-only; draft and guide creation use explicit layer commands. |
| PNG/sheet import, reference-sheet slicing, order, frame durations | `import_image`, `slice_reference_sheet`, raw `ImportSpriteSheet` | Named / Raw / File transfer. Source PNG with explicit frame order and timing. |
| Palette edit, insert, remove, reorder, rename, ramp, dedupe, sort, remap, convert, quantize, export | `get_palette`, `set_palette`, `add_color`, `replace_color`, `apply_ramp`, `export_palette`, raw `EditPalette`, `RemapPalette`, `ConvertColorMode`, `AdjustColors` | Named / Raw. Existing validation preserves indexed bytes and transparent zero. |
| Tilemap view, stamp, set tile pixels, palette/tile settings and export | `get_tilemaps`, `set_tile`, `stamp_tiles`, `export_tilemap`; raw `SetTilemap`, `StampTiles`, `SetTile` | Named / Raw. Shared tile definitions and exact placement. |
| PNG, APNG, GIF and image-sequence export; Sprite Sheet Maker row/grid/packed, scale and padding, per-tag engine presets | `export_png`, `export_apng`, `export_gif`, `export_image_sequence`, `export_spritesheet`, `create_spritesheet_from_tags`, `export_sheet_maker` | Named / File transfer. Downloads are returned as MCP content. |
| Undo, Redo, named groups, Stage and inspect | `undo`, `redo`, `begin_batch`, `end_batch`, `apply_operations`, `get_changes_since` | Named. Existing confirmed history semantics. |
| Brief panel; reusable style definitions and coordinate checks | `get_art_brief`, `set_art_brief`, `get_style_bible`, `set_style_bible`, `check_style`; raw `SetArtBrief`, `SetStyleBible` | Named / Raw. One brief per project; one style definition can be attached to multiple sprites. |
| AI status and checklist, layer notes, checkpoint review, named snapshots and variants | `set_status`, `set_plan`, `update_plan_step`, `note_layer`, `submit_checkpoint`, `get_checkpoint_decision`, `wait_for_checkpoint`, `save_snapshot`, `list_snapshots`, `restore_snapshot`, `create_variant`, `compare_variants`, `promote_variant` | Named. Approval, STOP, Resume, mode and scope controls require the approved browser editor. |
| Theme, text size, reduced motion, tool/selection and reference view preferences | `get_editor_settings`, `set_editor_settings`, `set_active_tool`, `set_tool_options`, `show_references`, `set_onion_skin` | View. Credential-free settings subset only. |
| Remapped keyboard shortcuts, welcome/tour and local help, native clipboard permissions, browser recovery, UI layout | Existing registered editor actions and equivalent named/raw workflows above | Presentation and browser-local controls keep their own lifecycle. MCP does not change the browser's shortcut bindings, request operating-system permissions or read IndexedDB recovery records. |

## Browser-local presentation

Opening menus and dismissing dialogs, local previews and inspector arrangement, the beginner tour, and the Watch activity viewer are registered UI operations. They are not remotely clicked. The underlying artwork, export, inspection and safe view commands are in the matrix. Browser and MCP clipboards are separate so the bridge never reads the system clipboard. The disabled Sprite placeholder has no action to register.

Related: [[MCP_TOOLS]], [[ARCHITECTURE]], [[SHEET_MAKER]], [[TESTING]].
