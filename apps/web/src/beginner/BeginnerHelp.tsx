import { useEffect, useId, useRef, useState } from "react";
import { actionAttributes, actionButton } from "../actions/registry.js";
import "./help.css";

const mcpSetup = JSON.stringify(
  {
    mcpServers: {
      dottery: {
        command: "node",
        args: [
          "/absolute/path/to/dottery-runtime/node_modules/dottery/dist/bin/dottery.mjs",
          "mcp",
        ],
      },
    },
  },
  null,
  2,
);

export function BeginnerHelp({
  onClose,
  reducedMotion,
  onReducedMotion,
  textScale,
  onTextScale,
}: {
  onClose: () => void;
  reducedMotion: boolean;
  onReducedMotion: (value: boolean) => void;
  textScale: number;
  onTextScale: (value: number) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const [copyStatus, setCopyStatus] = useState("");

  useEffect(() => {
    const opener = document.activeElement;
    const element = dialog.current;
    element?.showModal();
    return () => {
      element?.close();
      const focusTarget =
        opener?.closest("details:not([open])")?.querySelector("summary") ?? opener;
      if (focusTarget instanceof HTMLElement) focusTarget.focus();
    };
  }, []);

  async function copySetup() {
    setCopyStatus("");
    try {
      await navigator.clipboard.writeText(mcpSetup);
      setCopyStatus("MCP setup copied.");
    } catch {
      setCopyStatus("Clipboard unavailable. Copy the JSON from the field below.");
    }
  }

  return (
    <dialog
      ref={dialog}
      className="beginner-help"
      aria-labelledby={title}
      style={{ fontSize: `calc(1.2rem * ${textScale / 100})` }}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="beginner-help-header">
        <h2 id={title}>Drawing help</h2>
        <button type="button" {...actionButton("closeDialog", onClose)}>
          Close
        </button>
      </header>
      <div className="beginner-help-body">
        <section className="beginner-help-section">
          <h3>Why does my line look wrong?</h3>
          <p>
            <strong>Clunky corners?</strong> Turn on Pixel-perfect in Draw. It removes the extra
            corner pixel from thin Pencil strokes so turns look cleaner.
          </p>
          <p>
            <strong>Line too thick?</strong> Set Brush size to 1 for a thin stroke. Use the Line
            tool to draw a straight edge between two points.
          </p>
          <p>
            <strong>Seeing a second stroke?</strong> Symmetry repeats your marks. Set Symmetry mode
            to None when you only want one stroke.
          </p>
          <p>Open More if you don’t see Draw or Symmetry.</p>
        </section>
        <section className="beginner-help-section">
          <h3>Reading and motion</h3>
          <label className="beginner-help-control">
            <input
              {...actionAttributes("settings")}
              type="checkbox"
              checked={reducedMotion}
              onChange={(event) => onReducedMotion(event.currentTarget.checked)}
            />
            <span>Reduce motion</span>
          </label>
          <label className="beginner-help-control beginner-help-size">
            <span>Text size</span>
            <input
              {...actionAttributes("settings")}
              type="range"
              min={100}
              max={150}
              value={textScale}
              aria-valuetext={`${textScale}%`}
              onChange={(event) => onTextScale(event.currentTarget.valueAsNumber)}
            />
            <span aria-hidden="true">{textScale}%</span>
          </label>
        </section>
        <details className="beginner-help-ai">
          <summary {...actionAttributes("menu")}>AI coach (optional)</summary>
          <div className="beginner-help-section">
            <p>
              Connect Dottery to your AI client with MCP and open a shared project. Then paste one
              of these prompts into your AI chat:
            </p>
            <ul>
              <li>
                Help me draw a 32x32 sword from my reference. Use Dottery to find the reference in
                my shared project and use the sprite_from_reference prompt to plan a separate sprite
                with up to eight colors. Let me review the plan before you draw.
              </li>
              <li>
                Help me clean up the outline of my sprite. Use dottery_render_preview with the grid
                on and tell me which pixels you would change. Wait for my approval before editing.
              </li>
            </ul>
            <p>
              Install the Dottery tarball with{" "}
              <code>npm install --prefix ./dottery-runtime ./dottery-0.1.0.tgz</code>. Replace the
              example path with the full path to your installed <code>dottery.mjs</code>. Paste the
              JSON into the settings of a client that uses <code>mcpServers</code>.
            </p>
            <div className="beginner-help-copy">
              <button type="button" {...actionButton("copySetup", () => void copySetup())}>
                Copy MCP setup
              </button>
              <span role="status">{copyStatus}</span>
            </div>
            <textarea
              aria-label="MCP setup JSON"
              rows={8}
              readOnly
              spellCheck={false}
              value={mcpSetup}
            />
          </div>
        </details>
      </div>
    </dialog>
  );
}
