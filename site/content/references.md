# Reference images

Use your own image or one you have permission to study. The sample's original color study is included with Tern.

![Tern's editable pixel sprite and its painted color study shown beside the canvas](../assets/reference-study.webp)

## Add a reference

1. Drag a PNG, JPEG, WebP, or GIF onto the canvas, or choose **File → Add reference**. An animated image is shown as its first frame.
2. Paste an image from the system clipboard (PNG) with the canvas focused.
3. In Watch mode, place an image in the configured reference directory and adopt it from **File → Inbox**.
4. In a connected MCP client, use [`dottery_add_reference`](../../docs/MCP_TOOLS.md#references-and-inbox) with supported image bytes or an approved file path.

## Study, trace, or build poses

Select **Beside** to compare the reference and sprite at your working zoom. Use **Trace guide** to align a guide, or inspect its colors to build your own palette. Make final changes on a separate artwork layer. References and guide layers stay in `.dottery` saves and are omitted from artwork exports.

For consecutive poses in a sheet, choose **File → Import frames from reference**, set the cell size, check frame order, and apply. The [AI playbook's reference workflow](../../docs/AI_PLAYBOOK.md#working-from-a-reference) describes the same review steps for an assistant.
