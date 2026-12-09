# Dottery launch kit

Drafts for the owner to review. Replace `[demo]` with `https://34rns.github.io/Dottery/app/` after Pages has been approved, deployed, and tested. `[repo]` is `https://github.com/34rns/Dottery`. Use [real capture alt text](media/README.md) on each platform. No model-generated quality, traction, or ranking claims.

## Show HN

**Title:** Show HN: Dottery – a local pixel art editor with shared MCP edits

**Link:** `[demo]` so readers can try it without an account. Put the [editor screenshot](media/editor-overview.png) and [Watch GIF](media/ai-draws-live.gif) in the linked README; no image attachment is needed in the HN submission.

> I built Dottery because I wanted an assistant to edit the same sprite I was looking at. In Watch mode, I can see the cursor move, review what changed, and Undo a batch from the editor. The project, daemon, and exports stay local. The browser demo starts with a small editable forest scene and walk cycle and works without AI or an account. I'd like to know which part of the manual or headless workflow you find hardest to reproduce.

Check the [Show HN guidelines](https://news.ycombinator.com/showhn.html) and make sure the demo is ready to try before posting.

## Reddit: pixel art and gamedev drafts

**Rules status, 2026-12-09:** Reddit returned a network security block for both [r/PixelArt rules](https://www.reddit.com/r/PixelArt/about/rules/) and [r/gamedev rules](https://www.reddit.com/r/gamedev/about/rules/). Their current rules on self-promotion, tool links and AI-related content could not be confirmed. Both drafts are on hold. Read the live rules and pinned threads before using either one. If a community restricts tools to a feedback/showcase thread, use that thread only if the moderators allow the content. If AI-related tools or self-promotion are disallowed, skip the post.

### r/PixelArt: art and process

**Title:** How I built a six-frame lantern keeper walk in a local pixel editor

> I made this walk loop for Lantern Trail, a CC0 sample for a pixel editor I maintain. I used six poses and kept the lantern's silhouette visible against the coat in the passing frames. The still shows the original color study beside the sprite. I'd appreciate critique on the contact poses: does the foot planting read at native size?

Attach [the reference screenshot](media/reference-layer.png) and [the Walk GIF](media/animation-playback.gif) if permitted. Discuss optional MCP assistance and link `[demo]` only if the community's rules allow it; disclose that you're a maintainer. The sample was built with the project's CLI from original pixel grids.

### r/gamedev: export workflow

**Title:** Feedback wanted: how would you import this walk atlas into your engine?

> I maintain Dottery, an open-source pixel editor. I made a small scene with a four-tile set and a character walk loop. The editor exports a PNG atlas and a Phaser JSON sidecar; other presets have different metadata. If you use an atlas in a real project, which frame metadata or import step makes the biggest difference to you?

Attach [the atlas screenshot](media/spritesheet-export.png) and [the tilemap screenshot](media/tilemap.png). If allowed, include `[demo]` and the [engine preset guide](SHEET_MAKER.md) as context for feedback.

## itch.io tools page

**Name:** Dottery · local pixel art editor

> Draw sprites on an integer grid, edit layers and frames, and export sprite sheets for your game. The sample opens with a forest tilemap and an editable character loop. Keep a reference image beside the canvas or trace it on a guide that stays out of exports.
>
> Dottery is free and MIT-licensed. Work by hand in the browser demo, or install it locally to use the CLI, headless exports, and the optional MCP bridge. Use Save as `.dottery` to keep the editable project.

Use the **Tool** classification if available, link the approved local install and demo, and attach the [1280×640 social image](../branding/social-preview.png), [overview](media/editor-overview.png), [timeline](media/timeline-animation.png), and [atlas screenshot](media/spritesheet-export.png). Follow the [creator guide](https://itch.io/docs/creators/getting-started) and check the live upload/index rules before posting.

## X and Bluesky thread

1. I made Dottery, a local pixel art editor with layers, animation, tilemaps, and sprite sheet export. Try the editable Lantern Trail sample in your browser: `[demo]` · Attach [the overview](media/editor-overview.png).
2. Watch mode shows an MCP assistant's edits on the same canvas. A batch enters shared history, so you can Undo it from the editor. · Attach [the live Watch GIF](media/ai-draws-live.gif), or use [its still](media/ai-watch-mode.png) if the platform treats GIFs as video.
3. I use the headless CLI for repeatable exports. The source, docs, and native sample are available under their open licenses: `[repo]` · Attach [the sheet preview](media/spritesheet-export.png).

## 60-second demo script

| Time | Visual | Narration |
| --- | --- | --- |
| 0:00–0:08 | [Logo](../branding/logo-pixel-8x.png), then [Lantern Trail overview](media/editor-overview.png) | “Dottery is a local pixel art editor. This is Lantern Trail, a little forest scene you can take apart and redraw.” |
| 0:08–0:19 | [Manual drawing GIF](media/drawing-demo.gif) and [palette still](media/palette-tools.png) | “Pick a color, draw on an exact grid, and undo a whole stroke in one step.” |
| 0:19–0:29 | [Reference-to-sprite GIF](media/reference-to-sprite.gif) | “Keep a study beside the sprite, or align it as a trace guide. Both stay in the project and out of the export.” |
| 0:29–0:40 | [Animation GIF](media/animation-playback.gif) into [sheet preview](media/spritesheet-export.png) | “Adjust the timing on a walk loop, then send the frames to your game as an atlas.” |
| 0:40–0:53 | [Watch GIF](media/ai-draws-live.gif) and [Watch still](media/ai-watch-mode.png) | “In Watch, an MCP assistant can edit the same project. See its cursor, pause to review, or take over. Your shared history still handles Undo.” |
| 0:53–1:00 | [Social card](../branding/social-preview.png) with approved demo URL | “Try Lantern Trail in your browser. Install Dottery locally for Watch and headless scripts.” |

Caption the narration and leave the demo URL on screen for the full end card. This is a script and shot list; the MP4 is not part of this kit.
