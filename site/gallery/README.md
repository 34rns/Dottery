# Show your art

A small collection of pixel artwork made in Dottery. The first piece is the project's own Lantern Trail sample. Community entries are reviewed before they appear here.

## Submit a piece

1. Choose art you created and have the right to share. Remove private references and personal information from the final image. Credit any collaborators and disclose how AI tools contributed, if used.
2. Fork the repository. Add a new folder under `site/gallery/` with a short lowercase slug, an original PNG or WebP (up to 256 KiB, sides at most 2,048 pixels), and `entry.json`. Choose `CC0-1.0`, `CC-BY-4.0`, or `CC-BY-SA-4.0`. The shared image is published under that license; make sure every contributor agrees.
3. Copy the [Lantern Trail metadata](lantern-trail/entry.json) and change `title`, `author` (your public name or handle), `alt`, `license`, and `image`. Describe what's visible in `alt` instead of repeating the title. Use a lowercase filename such as `art.png`.
4. Run `pnpm site:build` and open the gallery in the [local preview](../README.md). Open a pull request explaining how you made the work and confirming the license. The repository's [code of conduct](../../CODE_OF_CONDUCT.md) applies.

Submit the public image with the PR. Keep editable native files with private content on your own device.
