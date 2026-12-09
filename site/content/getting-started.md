# Getting started

Start in the [browser demo](../../apps/web/index.html) if you want to draw immediately. Install Dottery locally for Watch, headless scripts, and the MCP bridge.

## Install the local editor

Use Node.js 26.12.1 and pnpm 12.26.0 to match CI. From a clean checkout:

```sh
git clone https://github.com/34rns/Dottery.git && cd Dottery
pnpm install --frozen-lockfile --ignore-scripts && pnpm pack:local
npx --yes --package=./dottery-0.1.0.tgz -- dottery serve --watch --sample
```

The last command opens Courier Crossing. Add `--no-open` for a printed URL, or replace `--sample` with `--project path/to/file.dottery`. Press Ctrl+C in the terminal to stop the local daemon. The [README](../../README.md#quick-start) also explains the CI tarball.

## Draw and save

1. Choose a sprite and a visible, unlocked artwork layer. Select the Pencil, pick a color, then draw on the canvas.
2. Undo a stroke with Ctrl+Z with the editor focused. Choose **File → Save as .dottery** to keep editable layers and frames.
3. Choose **File → Export artwork** for a PNG preview or an animation.

Continue with the [Beginner guide](beginner.md), [manual guide](manual.md), or [MCP setup](../../docs/MCP_TOOLS.md#readme-build-and-connect).
