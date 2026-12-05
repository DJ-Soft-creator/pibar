// Screen sharing and control for Pi (pure logic, tested in screenMode.test.ts). The Pi extension pibar-screen
// (src-tauri/extensions/pibar-screen.ts) sends each request as a dialog request: title "pibar-screen", the request as
// JSON in the placeholder. src/main/screenControl.ts asks the user and answers with JSON (screenAnswer).
import { t } from "./i18n";

/** What a session allows: nothing, screenshots (share) or screenshots plus input (control) */
export type ScreenMode = "off" | "share" | "control";

export const SCREEN_MODES: ScreenMode[] = ["off", "share", "control"];

/** Title of the extension's dialog requests */
export const SCREEN_TAG = "pibar-screen";

/** Longest text one "type" request may carry (the same limit as src-tauri/src/screen.rs) */
export const MAX_TYPE_TEXT = 2000;

export type ScreenActionKind = "view" | "click" | "type" | "key" | "scroll";

/** One request of the extension (Rust: screen::Action) */
export interface ScreenAction {
  action: ScreenActionKind;
  x?: number;
  y?: number;
  button?: "left" | "right";
  double?: boolean;
  text?: string;
  keys?: string;
  direction?: "up" | "down" | "left" | "right";
  amount?: number;
  /** Size of the screenshot x and y refer to */
  imgW?: number;
  imgH?: number;
  /** view: the user drags a region instead of sharing the whole screen */
  region?: boolean;
  /** Pi's reason, shown in the approval dialog */
  reason?: string;
}

/** A screenshot from PiBar (Rust: screen::Shot) */
export interface ScreenShot {
  data: string;
  mimeType: string;
  width: number;
  height: number;
}

/** Permissions of this Mac (Rust: screen::Status) */
export interface ScreenStatus {
  supported: boolean;
  capture: boolean;
  control: boolean;
}

const KINDS: ScreenActionKind[] = ["view", "click", "type", "key", "scroll"];
const DIRECTIONS = ["up", "down", "left", "right"] as const;

const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v.length <= max ? v : undefined);

/**
 * The request in a dialog request of the extension, checked field by field; null = not a screen request or broken.
 * Coordinates must lie in the screenshot they refer to.
 */
export function parseScreenRequest(req: {
  method: string;
  title?: string;
  placeholder?: string;
  prefill?: string;
}): ScreenAction | null {
  if (req.title !== SCREEN_TAG || (req.method !== "input" && req.method !== "editor")) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(req.placeholder || req.prefill || "");
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const action = raw.action as ScreenActionKind;
  if (!KINDS.includes(action)) return null;
  const reason = str(raw.reason, 500)?.trim() || undefined;
  if (action === "view") return { action, reason };
  if (action === "type") {
    const text = str(raw.text, MAX_TYPE_TEXT);
    return text ? { action, text, reason } : null;
  }
  if (action === "key") {
    const keys = str(raw.keys, 40)?.trim();
    return keys ? { action, keys, reason } : null;
  }
  const x = num(raw.x);
  const y = num(raw.y);
  const imgW = num(raw.imgW);
  const imgH = num(raw.imgH);
  if (x === undefined || y === undefined || !imgW || !imgH) return null;
  if (x < 0 || y < 0 || x > imgW || y > imgH) return null;
  if (action === "click")
    return {
      action,
      x,
      y,
      imgW,
      imgH,
      button: raw.button === "right" ? "right" : "left",
      double: raw.double === true,
      reason,
    };
  const direction = DIRECTIONS.find((d) => d === raw.direction);
  if (!direction) return null;
  const amount = Math.min(30, Math.max(1, Math.round(num(raw.amount) ?? 5)));
  return { action, x, y, imgW, imgH, direction, amount, reason };
}

/** May this request run in this mode? A screenshot needs share or control, every input needs control */
export function allowedIn(mode: ScreenMode, a: ScreenAction): boolean {
  if (mode === "off") return false;
  return a.action === "view" || mode === "control";
}

/** Why a request is refused without asking (mode too low), for Pi */
export function refusal(mode: ScreenMode): string {
  return mode === "off"
    ? "Screen sharing is off in PiBar. The user can turn it on in the session header (Screen)."
    : "The user only shares the screen (screenshots). You cannot click or type: tell the user step by step what to do.";
}

/** The answer for the extension: a screenshot or an error text (in English, for the model) */
export function screenAnswer(shot: ScreenShot | null, error?: string): string {
  if (!shot) return JSON.stringify({ ok: false, error: error || "Not done." });
  return JSON.stringify({
    ok: true,
    image: shot.data,
    mimeType: shot.mimeType,
    width: shot.width,
    height: shot.height,
  });
}

/** "cmd+shift+t" → "⌘⇧T" for the approval dialog */
export function keyLabel(keys: string): string {
  const sym: Record<string, string> = {
    cmd: "⌘",
    command: "⌘",
    meta: "⌘",
    super: "⌘",
    shift: "⇧",
    ctrl: "⌃",
    control: "⌃",
    alt: "⌥",
    option: "⌥",
    opt: "⌥",
    enter: "↩",
    return: "↩",
    tab: "⇥",
    escape: "Esc",
    esc: "Esc",
    backspace: "⌫",
    delete: "⌫",
    up: "↑",
    down: "↓",
    left: "←",
    right: "→",
    space: "␣",
  };
  return keys
    .split("+")
    .map((k) => k.trim().toLowerCase())
    .map((k) => sym[k] ?? (k.length === 1 ? k.toUpperCase() : k.charAt(0).toUpperCase() + k.slice(1)))
    .join("");
}

/** Title of the approval dialog */
export function actionTitle(a: ScreenAction): string {
  switch (a.action) {
    case "view":
      return t("Pi wants to see your screen");
    case "click":
      return t("Pi wants to click");
    case "type":
      return t("Pi wants to type");
    case "key":
      return t("Pi wants to press a key");
    case "scroll":
      return t("Pi wants to scroll");
  }
}

/** One line on what exactly happens (the text to type is shown separately) */
export function describeAction(a: ScreenAction): string {
  const at = a.x !== undefined && a.y !== undefined ? `(${Math.round(a.x)}, ${Math.round(a.y)})` : "";
  switch (a.action) {
    case "view":
      return t("One screenshot of your main display goes to Pi.");
    case "click": {
      const what = a.double ? t("Double click") : a.button === "right" ? t("Right click") : t("Click");
      return t("{what} at {at} – the red mark in the picture", { what, at });
    }
    case "type":
      return t("Types this text into the field that has the focus:");
    case "key":
      return t("Presses {keys}", { keys: keyLabel(a.keys ?? "") });
    case "scroll": {
      const dir = { up: t("up"), down: t("down"), left: t("left"), right: t("right") }[a.direction ?? "down"];
      return t("Scrolls {n} lines {dir} at {at}", { n: a.amount ?? 5, dir, at });
    }
  }
}
