// The line above the input that says what Pi is doing in the session on screen: starting, working, which tool, and
// for how long. It shows in every chat view, quietly; only while Pi uses the screen it is red.
import { mmss } from "../shared/callTiming";
import { $, h } from "../shared/dom";
import { t } from "../shared/i18n";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

type WorkTab = Pick<SessionTab, "starting" | "alive" | "streaming" | "workSince" | "activity" | "bg">;

/** What the line says about a session: the text and since when; null = nothing is going on */
export function workState(tab: WorkTab | null): { text: string; since: number; screen?: boolean } | null {
  if (!tab) return null;
  if (tab.bg) return { text: t("Pi is working in the background …"), since: tab.bg.started };
  if (tab.starting) return { text: t("Session is starting …"), since: tab.starting };
  if (!tab.alive || !tab.streaming) return null;
  // the tools of the extension pibar-screen
  if (tab.activity.startsWith("screen_"))
    return { text: t("Pi is using your screen …"), since: tab.workSince, screen: true };
  // the tools of the extension pibar-apps: the screen stays the user's, so no red
  if (tab.activity.startsWith("app_"))
    return { text: t("Pi is using an app in the background …"), since: tab.workSince };
  return {
    text: tab.activity ? t("Pi is working: {tool} …", { tool: tab.activity }) : t("Pi is working …"),
    since: tab.workSince,
  };
}

const text = h("span", { class: "work-text", role: "status" });
const time = h("span", { class: "work-time" });

/** Draw the line for the session on screen; only touches the page when something changed */
export function renderWorkLine() {
  const el = $("activity");
  const work = workState(state.active);
  el.hidden = !work;
  if (!work) {
    text.textContent = "";
    return;
  }
  el.classList.toggle("screen", !!work.screen);
  if (!text.isConnected) el.append(h("span", { class: "sess-state busy", "aria-hidden": "true" }), text, time);
  if (text.textContent !== work.text) text.textContent = work.text;
  time.textContent = mmss(Date.now() - work.since);
}

/** Keep the time going (and notice a session that starts); call once at startup */
export function wireWorkLine() {
  window.setInterval(renderWorkLine, 500);
}
