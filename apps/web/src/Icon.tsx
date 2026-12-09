type IconName =
  | "pan"
  | "pencil"
  | "eraser"
  | "selection"
  | "lasso"
  | "wand"
  | "move"
  | "zoom"
  | "line"
  | "rectangle"
  | "ellipse"
  | "picker"
  | "gradient"
  | "pin"
  | "fill"
  | "plus"
  | "minus"
  | "fit"
  | "grid"
  | "help"
  | "settings";

const paths: Record<IconName, string> = {
  pan: "M8 12V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-6a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v6c0 4-2 7-6 7h-2c-2 0-3-1-4-3l-4-6a1.5 1.5 0 0 1 2-2l2 2Z",
  pencil: "m4 16 11-11 4 4L8 20H4v-4Zm9-9 4 4M4 16l4 4",
  eraser: "m4 14 9-9 7 7-9 9H9l-5-5v-2Zm5-5 7 7M11 21h10",
  selection: "M5 9V5h4m6 0h4v4m0 6v4h-4m-6 0H5v-4",
  lasso: "M6 16c-5-4-1-12 7-12s12 9 3 13H8c-5 0-5 5-1 5 3 0 4-4 1-5",
  wand: "m4 20 12-12m-3-3 6 6M6 3v4M4 5h4m12-3v4m-2-2h4M18 17v4m-2-2h4",
  move: "M12 2v20M2 12h20M8 6l4-4 4 4m-8 12 4 4 4-4M6 8l-4 4 4 4m12-8 4 4-4 4",
  zoom: "M16 16l6 6M10 5v10M5 10h10M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z",
  line: "m5 19 14-14M4 18h2v2H4v-2Zm14-14h2v2h-2V4Z",
  rectangle: "M4 5h16v14H4V5Z",
  ellipse: "M21 12a9 7 0 1 1-18 0 9 7 0 0 1 18 0Z",
  picker: "m14 4 6 6m-2-8 4 4-13 13H5v-4L18 2ZM3 21l2-2",
  gradient: "M4 4h16v16H4V4Zm4 0v16m4-16v16m4-16v16",
  pin: "M12 22s7-6 7-13a7 7 0 1 0-14 0c0 7 7 13 7 13Zm0-10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z",
  fill: "m5 10 7-7 9 9-8 8-9-9 1-1Zm-1 1h17M6 3l7 7M4 17c0 2-2 3-2 5a2 2 0 0 0 4 0c0-2-2-3-2-5Z",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  fit: "M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5M8 8h8v8H8V8Z",
  grid: "M4 4h16v16H4V4Zm0 8h16M12 4v16",
  help: "M9 8a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 4h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z",
  settings: "M4 7h16M4 17h16M8 4v6m8 4v6",
};

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
