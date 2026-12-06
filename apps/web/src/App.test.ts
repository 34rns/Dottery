import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { App } from "./App.js";

test("the scaffold page identifies PixelForge with a heading", () => {
  expect(renderToStaticMarkup(createElement(App))).toBe("<main><h1>PixelForge</h1></main>");
});
