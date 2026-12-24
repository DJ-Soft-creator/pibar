// Screenshots as evidence in the chat (pure part, tested in shotView.test.ts): how they are shown, and what a tool
// result says about its picture. The strip itself is src/main/shotStrip.ts.
import { t, type Msg } from "./i18n";

/** fold: one line to open, like a tool call; mini: small pictures; last: the newest big, the earlier ones small */
export type ShotView = "fold" | "mini" | "last";

export const SHOT_VIEWS: [ShotView, Msg, Msg][] = [
  ["fold", "Collapsed", "One line to open, like a tool call"],
  ["mini", "Small pictures", "Every step as a small picture"],
  ["last", "Last one big", "The newest screenshot big, the earlier ones small"],
];

export function isShotView(v: unknown): v is ShotView {
  return v === "fold" || v === "mini" || v === "last";
}

/** Tools whose pictures are evidence of what Pi did on the Mac (extensions pibar-apps and pibar-screen) */
export function isShotTool(name: string | undefined): boolean {
  return !!name && (name.startsWith("app_") || name.startsWith("screen_"));
}

export interface ShotInfo {
  caption: string;
  /** Place of the click as a share of width and height (0–1) */
  mark: [number, number] | null;
}

const SCREEN: Record<string, Msg> = {
  screen_view: "Screenshot",
  screen_click: "Click",
  screen_type: "typed",
  screen_key: "Key",
  screen_scroll: "Scroll",
};

/** Caption and mark from the details of a tool result (written by src/shared/appControl.ts appAnswer) */
export function shotInfo(tool: string, details: unknown): ShotInfo {
  const d = (details && typeof details === "object" ? details : {}) as Record<string, unknown>;
  const label = SCREEN[tool];
  const caption = typeof d.did === "string" && d.did ? d.did.slice(0, 200) : label ? t(label) : tool;
  const m = d.mark;
  const ok = Array.isArray(m) && m.length === 2 && m.every((v) => typeof v === "number" && v >= 0 && v <= 1);
  return { caption, mark: ok ? [m[0], m[1]] : null };
}
