import type { Palette, Project, RGBA, Sprite } from "@dottery/core";
import type { CommandData } from "@dottery/core/commands";

export type PanelCommand = (command: CommandData, label: string) => void;
export type ColorPanelProps = {
  simple?: boolean;
  primary: RGBA;
  secondary: RGBA;
  recent: readonly RGBA[];
  onColor: (color: RGBA, secondary?: boolean) => void;
  palette: Palette;
  onCommand: PanelCommand;
  error: (message: string) => void;
};
export type PalettePanelProps = ColorPanelProps & {
  sprite: Sprite;
  project: Project;
  revision: number;
};
export type LayersPanelProps = {
  simple?: boolean;
  sprite: Sprite;
  palette: Palette;
  activeId: string;
  revision: number;
  watchLayerId?: string | undefined;
  frameIndex?: number;
  onSelect: (layerId: string) => void;
  onCommand: PanelCommand;
  error: (message: string) => void;
};
