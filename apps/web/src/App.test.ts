import { createProject } from "@dottery/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { App } from "./App.js";
import { uiActionRegistry } from "./actions/registry.js";
import { createDrawingTestProject } from "./demo.js";
import { createStandaloneStore } from "./document/store.js";

test("the Pro editor exposes its workspace, navigation, view settings and status", () => {
  const html = renderToStaticMarkup(createElement(App, { initialMode: "pro" }));
  expect(html).toContain(">Dottery</h1>");
  for (const name of ["Application menu", "Tools", "Canvas workspace", "View settings", "Timeline"])
    expect(html).toContain(`aria-label="${name}"`);
  expect(html).toContain('role="status"');
  expect(html).toContain("Fit canvas");
  expect(html).toContain("Pixel grid");
  expect(html).toContain("Guide grid");
});

test("the Pro editor exposes drawing, selection and transform controls", () => {
  const html = renderToStaticMarkup(createElement(App, { initialMode: "pro" }));
  expect(html).toMatch(/<button(?=[^>]*aria-label="Pencil")(?![^>]*disabled="")[^>]*>/);
  expect(html).toMatch(/<button(?=[^>]*aria-label="Pan")(?=[^>]*aria-pressed="true")[^>]*>/);
  expect(html).toMatch(/<button(?=[^>]*aria-label="Rectangle select")(?![^>]*disabled="")[^>]*>/);
  for (const label of [
    "Ellipse select",
    "Lasso",
    "Magic wand",
    "Move",
    "Zoom tool",
    "Symmetry mode",
    "Tiled drawing",
  ])
    expect(html).toContain(`aria-label="${label}"`);
  for (const name of [
    "Brush size",
    "Brush shape",
    "Primary color",
    "Secondary color",
    "Undo",
    "Redo",
  ])
    expect(html).toContain(`aria-label="${name}"`);
  expect(html).not.toContain(">View only<");
});

test.each(["pro", "beginner"] as const)(
  "the rendered %s buttons and menus participate in the editor action registry",
  (initialMode) => {
    const html = renderToStaticMarkup(
      createElement(App, { initialMode, showWelcomeOnStart: initialMode === "beginner" }),
    );
    const controls = [...html.matchAll(/<(?:button|summary)\b[^>]*>[^<]*/g)].map(
      ([control]) => control,
    );
    const unregistered = controls.filter((control) => {
      if (control.includes('class="future-menu"') && control.includes('disabled=""')) return false;
      const id = /\bdata-editor-action="([^"]+)"/.exec(control)?.[1];
      return !id || !Object.hasOwn(uiActionRegistry, id);
    });
    expect(unregistered).toEqual([]);
    expect(html).toMatch(
      /<button(?=[^>]*aria-label="Pencil")(?=[^>]*data-editor-action="tool")[^>]*>/,
    );
    expect(html).toMatch(
      /<button(?=[^>]*aria-label="Fit canvas")(?=[^>]*data-editor-action="fit")[^>]*>/,
    );
  },
);

test("the editor defaults to Beginner and hides advanced tools in the simple workspace", () => {
  const html = renderToStaticMarkup(createElement(App));
  expect(html.includes('data-editor-mode="beginner"')).toBe(true);
  expect(html.includes('aria-label="Pencil"')).toBe(true);
  expect(html.includes('aria-label="Gradient"')).toBe(false);
});

test("an empty project has a useful view-only empty state", () => {
  const project = createProject({ id: "empty", sprites: [], palettes: [] });
  const html = renderToStaticMarkup(createElement(App, { project }));
  expect(html).toContain("No sprite loaded");
  expect(html).toContain('aria-label="Canvas workspace"');
});

test("App reads the supplied DocumentStore project and shared history metadata", () => {
  const source = createDrawingTestProject();
  const store = createStandaloneStore(source);
  store.execute(
    { type: "SetSpriteProperties", params: { spriteId: "sample-sprite", name: "Store artwork" } },
    "Rename artwork",
  );
  const html = renderToStaticMarkup(createElement(App, { store }));
  expect(html).toContain("Store artwork");
  expect(html).toMatch(/<button(?=[^>]*aria-label="Undo")(?![^>]*disabled="")[^>]*>/);
  expect(html).toContain("Undo Rename artwork");
  expect(source.sprites[0]?.name).toBe("Drawing reference");
  store.close();
});

test("App disables document history and shows the connection state of a closed store", () => {
  const store = createStandaloneStore(createDrawingTestProject());
  store.execute(
    { type: "SetSpriteProperties", params: { spriteId: "sample-sprite", name: "Kept artwork" } },
    "Rename artwork",
  );
  store.close();
  const html = renderToStaticMarkup(createElement(App, { store }));
  expect(html).toContain("Kept artwork");
  expect(html).toContain("Disconnected");
  expect(html).toMatch(/<button(?=[^>]*aria-label="Undo")(?=[^>]*disabled="")[^>]*>/);
});
