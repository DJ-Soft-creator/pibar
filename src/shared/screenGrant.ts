// Allowing screen requests for a while (pure logic, tested in screenGrant.test.ts): the user picks minutes or hours,
// and until then src/main/screenControl.ts carries out the requests of that session without asking. When the time is
// over every request is asked again. Also: does a model take images at all, as far as Pi knows?
import type { PiModel } from "./api";
import { t } from "./i18n";
import type { ScreenMode } from "./screenMode";

/** What the user grants a session: the mode and how long it goes without questions (0 = every request asks) */
export interface ScreenGrant {
  mode: ScreenMode;
  minutes: number;
}

/** A session that may see or operate the screen right now (main window → quick bar, event `screen-state`) */
export interface ScreenLive {
  title: string;
  mode: ScreenMode;
  /** End of the time without questions (ms since epoch), 0 = every request asks */
  until: number;
}

/** Events between the main window, the quick bar and the menu bar (src-tauri/src/lib.rs emits `stop` too) */
export const ScreenEvent = { state: "screen-state", request: "screen-state-request", stop: "screen-stop" } as const;

export type GrantUnit = "min" | "h";

/** Longest time without questions: a day */
export const MAX_GRANT_MINUTES = 24 * 60;
/** Times offered in the menu of the header, in minutes */
export const GRANT_PRESETS = [5, 15, 30, 60, 120];

/** The typed time in whole minutes, 1 … MAX_GRANT_MINUTES; null = not a usable number */
export function grantMinutes(value: string | number, unit: GrantUnit): number | null {
  const n = typeof value === "number" ? value : Number(value.trim().replace(",", ".") || NaN);
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(MAX_GRANT_MINUTES, Math.max(1, Math.round(unit === "h" ? n * 60 : n)));
}

/** End of a time that starts now; 0 minutes (or nothing usable) = no time, every request asks */
export function grantUntil(minutes: number, now: number): number {
  const m = grantMinutes(minutes, "min");
  return m === null ? 0 : now + m * 60_000;
}

/** May a request go through without asking? */
export function isGranted(until: number, now: number): boolean {
  return until > now;
}

/** "15 min", "1 h", "1 h 30 min" */
export function minutesLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return [h ? `${h} h` : "", m || !h ? `${m} min` : ""].filter(Boolean).join(" ");
}

/** What is left of the time, rounded up to whole minutes; "" once it is over */
export function grantLeft(until: number, now: number): string {
  return isGranted(until, now) ? minutesLabel(Math.ceil((until - now) / 60_000)) : "";
}

/**
 * Why screenshots will not reach this model; "" = they will, or Pi does not say. Pi goes by the `input` list of its
 * model configuration: an own model without that entry counts as text only, and Pi then leaves every image out.
 */
export function imageProblem(model: Pick<PiModel, "id" | "input"> | null | undefined): string {
  if (!model || !Array.isArray(model.input) || model.input.includes("image")) return "";
  return t(
    'Pi has {model} listed as text only and leaves images out. If it can see: add "input": ["text", "image"] to the model in ~/.pi/agent/models.json on this host, then restart the session.',
    { model: model.id },
  );
}
