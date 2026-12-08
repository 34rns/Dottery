# Courier Crossing

`courier.dottery` contains an original 12×12 courier with a four-frame `Walk` loop and a second sprite with a 2×2 grid of four editable 4×4 courtyard tiles. Launch Dottery with `dottery --sample` to open it, or pass its path with `dottery --project`.

`courier-walk.gif` previews the Walk tag at 6×. Both files are generated from original ASCII artwork and share Dottery's MIT license. To regenerate them, run `pnpm --filter @dottery/core build`, then `node scripts/generate-sample.mjs` from the repository root.
