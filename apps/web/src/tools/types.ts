import type { RGBA } from "@dottery/core";
import type { RasterImage } from "@dottery/core/formats";

export type ToolName =
  | "pan"
  | "pencil"
  | "eraser"
  | "line"
  | "rectangle"
  | "ellipse"
  | "fill"
  | "picker"
  | "gradient";

/** Integer sprite-space positions; CanvasView owns pointer IDs and coalesced ordering. */
export type ToolSample = {
  x: number;
  y: number;
  button: number;
  pressure: number;
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
};

export type ToolSettings = {
  name: ToolName;
  size: number;
  shape: "square" | "circle";
  pixelPerfect: boolean;
  pressure: boolean;
  filled: boolean;
  primary: RGBA;
  secondary: RGBA;
};

export interface Tool {
  readonly active: boolean;
  readonly drawing: boolean;
  onPointerDown(sample: ToolSample): boolean;
  onPointerMove(sample: ToolSample): void;
  onPointerUp(sample: ToolSample): void;
  onKey(key: string): boolean;
  drawOverlay(): RasterImage | null;
  cancel(): void;
}
