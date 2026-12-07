import { createProject } from "@dottery/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { App } from "./App.js";

test("the editor exposes its workspace, navigation, view settings and status", () => {
  const html = renderToStaticMarkup(createElement(App));
  expect(html).toContain(">Dottery</h1>");
  for (const name of ["Application menu", "Tools", "Canvas workspace", "View settings", "Timeline"])
    expect(html).toContain(`aria-label="${name}"`);
  expect(html).toContain('role="status"');
  expect(html).toContain("Fit canvas");
  expect(html).toContain("Pixel grid");
  expect(html).toContain("Guide grid");
});

test("drawing, selection and transform controls are available", () => {
  const html = renderToStaticMarkup(createElement(App));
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

test("an empty project has a useful view-only empty state", () => {
  const project = createProject({ id: "empty", sprites: [], palettes: [] });
  const html = renderToStaticMarkup(createElement(App, { project }));
  expect(html).toContain("No sprite loaded");
  expect(html).toContain('aria-label="Canvas workspace"');
});
