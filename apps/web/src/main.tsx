import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import {
  createColorTestProject,
  createDrawingTestProject,
  createNamedDrawingTestProject,
} from "./demo.js";
import "./App.css";

const container = document.getElementById("root");

if (!container) {
  throw new Error("Dottery's root element is missing.");
}

const testOptions = import.meta.env.MODE === "e2e" ? new URLSearchParams(location.search) : null;
const fixture = testOptions?.get("fixture");
const testProject =
  fixture === "4x4" || fixture === "alpha"
    ? createColorTestProject(fixture === "alpha")
    : fixture === "drawing"
      ? createDrawingTestProject()
      : fixture === "named" || fixture === "indexed"
        ? createNamedDrawingTestProject(fixture === "indexed")
        : undefined;
const zoomText = testOptions?.get("zoom");
const testZoom =
  zoomText && /^[1-9]\d*$/.test(zoomText) && Number(zoomText) <= 1024
    ? Number(zoomText)
    : undefined;

createRoot(container).render(
  <StrictMode>
    <App
      {...(testProject === undefined ? {} : { project: testProject })}
      {...(testZoom === undefined ? {} : { initialZoom: testZoom })}
    />
  </StrictMode>,
);
