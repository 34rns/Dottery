import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.js";
import {
  createColorTestProject,
  createDrawingTestProject,
  createNamedDrawingTestProject,
} from "./demo.js";
import { BackendGate } from "./document/BackendGate.js";
import { decodeProjectFile } from "./recovery/codec.js";
import { RecoveryGate } from "./recovery/RecoveryGate.js";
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
const siteDemo = import.meta.env.MODE === "site-demo";
const connection = new URLSearchParams(siteDemo ? "" : location.search);
const daemonUrl = connection.get("daemon") ?? undefined;
const projectId = connection.get("project") ?? undefined;

async function loadDemo() {
  const signal = AbortSignal.timeout(15000);
  const response = await fetch(new URL("lantern-trail.dottery", document.baseURI), {
    credentials: "omit",
    redirect: "error",
    signal,
  });
  if (!response.ok) throw new Error(`Demo archive: HTTP ${response.status}`);
  return decodeProjectFile(await response.blob(), signal);
}

const root = createRoot(container);
const demoProject = siteDemo ? await loadDemo().catch(() => undefined) : undefined;
root.render(
  siteDemo && !demoProject ? (
    <div className="demo-loading" role="alert">
      <h1>Dottery browser demo</h1>
      <p>Lantern Trail could not load. Reload this page to try again.</p>
    </div>
  ) : (
    <StrictMode>
      <RecoveryGate>
        {(recovered) => (
          <BackendGate
            {...((recovered ?? demoProject ?? testProject)
              ? { project: recovered ?? demoProject ?? testProject }
              : {})}
            {...(daemonUrl === undefined ? {} : { daemonUrl })}
            {...(projectId === undefined ? {} : { projectId })}
          >
            {(store, replaceProject, initialOnion) => (
              <App
                store={store}
                replaceProject={replaceProject}
                initialOnion={initialOnion}
                protectInitialProject={recovered?.id === store.getState().project.id}
                showWelcomeOnStart={!siteDemo && !recovered && projectId === undefined}
                {...(testOptions && !testOptions.has("beginner") ? { initialMode: "pro" } : {})}
                {...(testZoom === undefined ? {} : { initialZoom: testZoom })}
              />
            )}
          </BackendGate>
        )}
      </RecoveryGate>
    </StrictMode>
  ),
);
