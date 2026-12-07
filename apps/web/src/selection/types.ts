import type { Project } from "@dottery/core";
import type { CelTarget, CommandData } from "@dottery/core/commands";
import type { RasterImage } from "@dottery/core/formats";
import type { SelectionMask } from "@dottery/core/selection";
import type { TransformOperation } from "@dottery/core/transform";

export type PasteMode = "floating" | "layer" | "sprite";
export type SelectionToolName = "select-rect" | "select-ellipse" | "lasso" | "wand" | "move";
export type SelectionToolSettings = {
  name: SelectionToolName;
  tolerance: number;
  contiguous: boolean;
};

/** All coordinates/masks use sprite space. Preview getters never expose live document bytes. */
export interface SelectionEditor {
  readonly selection: SelectionMask | null;
  readonly preview: RasterImage | null;
  readonly floating: boolean;
  readonly hasClipboard: boolean;
  select(mask: SelectionMask | null, notify?: boolean): void;
  copy(): RasterImage | null;
  cut(): RasterImage | null;
  paste(image?: RasterImage, mode?: PasteMode): void;
  /** Delta from the start of the pending move; commit=true applies it once. */
  move(dx: number, dy: number, commit?: boolean): void;
  transform(operation: TransformOperation): void;
  previewTransform(operation: TransformOperation | null): void;
  commit(): void;
  cancel(): void;
  crop(): void;
  trim(): void;
}

export type SelectionEditorOptions = {
  project: Project;
  getTarget: () => CelTarget;
  commit: (command: CommandData, label: string) => void;
  changed: () => void;
  error: (message: string) => void;
  /** Called after successful layer/sprite creation so the editor can activate the result. */
  activate?: (target: CelTarget) => void;
};
