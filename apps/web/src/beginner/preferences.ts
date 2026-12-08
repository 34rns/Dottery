export type EditorMode = "beginner" | "pro";

export type BeginnerPreferences = {
  mode: EditorMode;
  welcomeSeen: boolean;
  reducedMotion: boolean;
  textScale: number;
};

const key = "dottery.beginner.v1";
const cookieName = "dottery_editor_preferences=";

function loopbackPreferences(): string | undefined {
  try {
    return document.cookie
      .split(";")
      .map((cookie) => cookie.trimStart())
      .find((cookie) => cookie.startsWith(cookieName))
      ?.slice(cookieName.length);
  } catch {
    return undefined;
  }
}

function onLoopback(): boolean {
  return (
    typeof document !== "undefined" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(document.location.hostname)
  );
}

export function loadBeginnerPreferences(initialMode?: EditorMode): BeginnerPreferences {
  const defaults: BeginnerPreferences = {
    mode: initialMode ?? "beginner",
    welcomeSeen: false,
    reducedMotion: false,
    textScale: 100,
  };
  try {
    const cookie = onLoopback() ? loopbackPreferences() : undefined;
    const value = JSON.parse(
      cookie === undefined ? (localStorage.getItem(key) ?? "null") : decodeURIComponent(cookie),
    ) as Partial<BeginnerPreferences> | null;
    if (!value) return defaults;
    return {
      mode: initialMode ?? (value.mode === "pro" ? "pro" : "beginner"),
      welcomeSeen: value.welcomeSeen === true,
      reducedMotion: value.reducedMotion === true,
      textScale:
        typeof value.textScale === "number" &&
        Number.isInteger(value.textScale) &&
        value.textScale >= 100 &&
        value.textScale <= 150
          ? value.textScale
          : defaults.textScale,
    };
  } catch {
    return defaults;
  }
}

export function saveBeginnerPreferences(preferences: BeginnerPreferences): void {
  const content = JSON.stringify(preferences);
  // Packaged launches may change ports. A host-only cookie stores UI preferences only.
  if (onLoopback()) {
    const encoded = encodeURIComponent(content);
    try {
      // biome-ignore lint/suspicious/noDocumentCookie: Keep these small UI preferences across ports on browsers without the Cookie Store API.
      document.cookie = `${cookieName}${encoded}; Path=/; Max-Age=31536000; SameSite=Strict`;
      if (loopbackPreferences() === encoded) return;
    } catch {
      // Browser policy may deny cookies; fall back to the current origin's preferences.
    }
  }
  localStorage.setItem(key, content);
}
