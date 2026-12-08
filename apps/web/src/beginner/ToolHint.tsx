import { useEffect, useRef } from "react";
import "./help.css";

// Each row is eight pixels. # is a guide; digits reveal ink on that step and
// keep it. a, b, and x show ink only on steps 1, 2, and 1–2, respectively.
const inkSteps: Readonly<Record<string, readonly number[] | undefined>> = {
  "1": [1, 2, 3],
  "2": [2, 3],
  "3": [3],
  a: [1],
  b: [2],
  x: [1, 2],
};

const hints = new Map<string, ReturnType<typeof hint>>();

function hint(name: string, description: string, pattern: string, ...keys: string[]) {
  const pixels = pattern
    .split(" ")
    .flatMap((row, y) => Array.from(row, (mark, x) => ({ mark, cell: `M${x} ${y}h1v1h-1z` })));
  const guide = pixels
    .filter(({ mark }) => mark === "#")
    .map(({ cell }) => cell)
    .join("");
  const frames = [1, 2, 3].map((step) => ({
    step,
    ink: pixels
      .filter(({ mark }) => inkSteps[mark]?.includes(step))
      .map(({ cell }) => cell)
      .join(""),
  }));
  const demo = { name, description, guide, frames };
  for (const key of [name.toLowerCase(), ...keys]) hints.set(key, demo);
  return demo;
}

hint(
  "Pencil",
  "Drag to draw pixels in your chosen color.",
  "........ .....33. ....3... ...2.... ..2..... .1...... .1...... ........",
  "brush",
);
hint(
  "Eraser",
  "Drag to erase pixels from the current layer.",
  "........ .11111.. .11xa1.. .11ax1.. .11111.. ........ ........ ........",
);
hint(
  "Fill",
  "Click to fill a connected area of matching pixels with your chosen color.",
  "........ .######. .#1123#. .#1233#. .#2333#. .######. ........ ........",
  "bucket",
  "paint bucket",
);
hint(
  "Line",
  "Drag from one end to the other to draw a straight line.",
  "........ .1...... ..1..... ...2.... ....2... .....3.. ......3. ........",
);
hint(
  "Rectangle",
  "Drag between two corners to draw a box.",
  "........ .112233. .1....3. .2....3. .2....3. .233333. ........ ........",
);
hint(
  "Ellipse",
  "Drag to draw an oval. Hold Shift for a circle.",
  "........ ...11... ..2..2.. .2....2. .2....2. ..3..3.. ...33... ........",
);
hint(
  "Color picker",
  "Click a pixel in your artwork to use its color.",
  "........ .##.aa.. .##.aa.. ....b... ...b.... ....333. ....333. ....333.",
  "picker",
  "eyedropper",
);
hint(
  "Rectangle select",
  "Drag a box around the pixels you want to select.",
  "........ .1.2.3.. ..###.3. .2###... ..###.3. .3.3.3.. ........ ........",
  "select-rect",
  "select",
  "selection",
);
hint(
  "Ellipse select",
  "Drag an oval around the pixels you want to select.",
  "........ ...11... ..2##2.. .2####2. ..####.. ..3##3.. ...33... ........",
  "select-ellipse",
);
hint(
  "Lasso",
  "Draw a freehand outline around the pixels you want to select.",
  "........ ...1.2.. ..1#...2 .2####.. ..###.3. ..3..... ....3... ........",
);
hint(
  "Magic wand",
  "Click a pixel to select matching pixels that touch it or each other.",
  "........ ..1..... .#112... .#123... ...333.. ......#. .....##. ........",
  "wand",
);
hint(
  "Move",
  "Drag to move the selected pixels, or the current layer if nothing is selected.",
  "........ .aa..... .a...... ...bb... ...b.... .....33. .....3.. ........",
);
hint(
  "Pan",
  "Drag to move your view around the canvas without changing the artwork.",
  "#......# ........ .a.b.3.. aa.bb.33 .a.b.3.. ........ ........ #......#",
);
hint(
  "Gradient",
  "Drag to blend between your two colors using a pattern of pixels.",
  "........ .112#3#. .11#2##. .112#3#. .11#2##. .112#3#. ........ ........",
);
hint(
  "Tile stamp",
  "Click a tilemap cell to place the tile you picked from the tileset.",
  "...#.... .11#.22. .1.#.2.. ######## ...#.... .33#.... .3.#.... ...#....",
  "tile-stamp",
  "stamp",
);
hint(
  "Zoom tool",
  "Click to zoom in, or right-click to zoom out.",
  "........ ........ ..3333.. ..3223.. ..3213.. ..3333.. ........ ........",
  "zoom",
);
hint(
  "Toggle pixel grid",
  "Show or hide the pixel grid without changing the artwork.",
  "..2..3.. .#2##3.. 22222222 ..2..3.. ..2.#3.. 33333333 ..2..3.. ..2..3..",
  "pixel-grid",
  "grid",
);

export function ToolHint({
  tool,
  id,
  reducedMotion,
}: {
  tool: string;
  id: string;
  reducedMotion: boolean;
}) {
  const hintRef = useRef<HTMLSpanElement>(null);
  const demo = hints.get(tool.trim().toLowerCase());

  useEffect(() => {
    const element = hintRef.current;
    const button = element?.parentElement;
    if (!demo || !element || !(button instanceof HTMLButtonElement)) return;

    const rail = button.closest(".tool-rail");
    const listeners = new AbortController();
    const options = { signal: listeners.signal };
    let visibleListeners: AbortController | undefined;
    let hovered = false;
    let focused = button.matches(":focus-visible");

    // Viewport positioning lets the hint extend past the scrolling tool rail.
    const place = () => {
      const anchor = button.getBoundingClientRect();
      const viewport = document.documentElement;
      const visibleArea = rail?.getBoundingClientRect();
      const anchorVisible =
        anchor.width > 0 &&
        (!visibleArea || (anchor.bottom > visibleArea.top && anchor.top < visibleArea.bottom));
      element.hidden = !anchorVisible;
      if (!anchorVisible) return;

      const gap = 8;
      element.style.left = `${anchor.right}px`;
      element.style.maxWidth = `${viewport.clientWidth - anchor.right - gap}px`;
      const height = element.offsetHeight;
      const centered = anchor.top + (anchor.height - height) / 2;
      element.style.top = `${Math.max(gap, Math.min(centered, viewport.clientHeight - height - gap))}px`;
    };

    const update = () => {
      if (!hovered && !focused) {
        element.hidden = true;
        visibleListeners?.abort();
        visibleListeners = undefined;
        return;
      }

      if (!visibleListeners) {
        visibleListeners = new AbortController();
        const signal = visibleListeners.signal;
        window.addEventListener("scroll", place, { capture: true, signal });
        window.addEventListener("resize", place, { signal });
        window.addEventListener("blur", dismiss, { signal });
        window.addEventListener("keydown", onEscape, { signal });
        document.addEventListener("visibilitychange", onVisibility, { signal });
      }
      place();
    };

    function dismiss() {
      hovered = false;
      focused = false;
      update();
    }

    function onEscape(event: KeyboardEvent) {
      if (event.key === "Escape") dismiss();
    }

    function onVisibility() {
      if (document.hidden) dismiss();
    }

    button.addEventListener(
      "pointerenter",
      (event) => {
        if (event.pointerType === "touch" || !window.matchMedia("(any-hover: hover)").matches)
          return;
        hovered = true;
        update();
      },
      options,
    );
    button.addEventListener(
      "pointerleave",
      () => {
        hovered = false;
        update();
      },
      options,
    );
    button.addEventListener(
      "focus",
      () => {
        focused = button.matches(":focus-visible");
        update();
      },
      options,
    );
    button.addEventListener(
      "blur",
      () => {
        focused = false;
        update();
      },
      options,
    );

    // The tooltip sits inside the button, but clicking its content must not select the tool.
    element.addEventListener("pointerdown", (event) => event.preventDefault(), options);
    element.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        event.stopPropagation();
      },
      options,
    );
    update();
    return () => {
      listeners.abort();
      dismiss();
    };
  }, [demo]);

  if (!demo) return null;
  return (
    <span
      ref={hintRef}
      id={id}
      role="tooltip"
      className="beginner-tool-hint"
      data-animate={reducedMotion ? undefined : "true"}
      hidden
    >
      <span className="beginner-tool-hint-preview" aria-hidden="true">
        <span className="beginner-tool-hint-strip">
          {demo.frames.map(({ step, ink }) => (
            <svg
              key={step}
              aria-hidden="true"
              viewBox="0 0 8 8"
              width="32"
              height="32"
              shapeRendering="crispEdges"
            >
              {demo.guide ? <path fill="var(--muted)" d={demo.guide} /> : null}
              <path fill="var(--accent)" d={ink} />
            </svg>
          ))}
        </span>
      </span>
      <span className="beginner-tool-hint-copy">
        <strong aria-hidden="true">{demo.name}</strong>
        <span>{demo.description}</span>
      </span>
    </span>
  );
}
