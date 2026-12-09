import type { EditorAction, Palette, Sprite } from "@dottery/core";
import type { PanelCommand } from "../panels/types.js";

export type TimelineSpeed = NonNullable<
  Extract<EditorAction, { type: "timeline_options" }>["speed"]
>;

export type TimelineProps = {
  sprite: Sprite;
  simple?: boolean;
  frameIndex: number;
  layerId: string;
  revision: number;
  onSelect: (layerId: string, frameIndex: number) => void;
  onCommand: PanelCommand;
  error: (message: string) => void;
  playing: boolean;
  onTogglePlay: () => void;
  onPause: () => void;
  loop: boolean;
  onLoop: (loop: boolean) => void;
  speed: TimelineSpeed;
  onSpeed: (speed: TimelineSpeed) => void;
  tagName: string;
  onTag: (name: string) => void;
};
export type OnionSettings = {
  enabled: boolean;
  previous: number;
  next: number;
  opacity: number;
  previousTint: string;
  nextTint: string;
  position: "under" | "over";
  excludedLayers: string[];
};
export type OnionControlsProps = {
  sprite: Sprite;
  settings: OnionSettings;
  onChange: (settings: OnionSettings) => void;
};
export type PlaybackOptions = {
  sprite: Sprite | undefined;
  revision: number;
  frameIndex: number;
  tagName: string;
  loop: boolean;
  speed: number;
  onFrame: (index: number) => void;
  onError: (message: string) => void;
};
export type { Palette };
