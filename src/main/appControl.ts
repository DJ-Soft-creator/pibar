// Pi operates apps of this Mac in the background (macOS): the user keeps mouse, keyboard and the app in front. Per
// session on or off (SessionTab.appsOn), and each app needs its own allowance (SessionTab.appGrants) for a time or for
// the session; nothing of it is saved. Turning it on installs the Pi extension pibar-apps on the host and restarts Pi,
// so its tools exist only while it is on (src-tauri/src/apps.rs sets PIBAR_APPS). Every action comes back with a
// screenshot of the app's window, shown in the chat as evidence (shotStrip.ts). The menu bar shows "● Apps" while a
// session has it on; "Stop" there or in the quick bar ends it at once.
import { listen } from "@tauri-apps/api/event";
import { api } from "../shared/api";
import {
  appAnswer,
  appError,
  appGranted,
  appListAnswer,
  appUntil,
  APPS_TAG,
  describeApp,
  dropExpired,
  leftLabel,
  parseAppRequest,
  runsQuietly,
  spanLabel,
  type AppInfo,
  type AppRequest,
} from "../shared/appControl";
import { $, errMsg, h, openModal, toast } from "../shared/dom";
import { icon } from "../shared/icons";
import { t } from "../shared/i18n";
import type { UiRequest } from "../shared/piProtocol";
import { ScreenEvent } from "../shared/screenGrant";
import type { ScreenStatus } from "../shared/screenMode";
import { timeChoice } from "./grantTime";
import { openMenu, type MenuEntry } from "./menu";
import type { SessionTab } from "./sessionTab";
import { shotViewItems } from "./shotStrip";
import { state } from "./state";

const TIME_KEY = "pibar.apps.minutes";

let status: ScreenStatus | null = null;
let rerender: () => void = () => {};
let indicatorOn = false;
/** Switched off while Pi was working: restart (without the tools) once the run is over */
const restartLater = new WeakSet<SessionTab>();
/** One question and one action at a time, also across sessions */
let queue: Promise<void> = Promise.resolve();

async function loadStatus(): Promise<ScreenStatus> {
  status = await api.appsStatus().catch(() => ({ supported: false, capture: false, control: false }));
  return status;
}

// ---------- Header ----------

/** The "Apps" dropdown in the header: on or off, and how many apps are allowed; hidden off macOS */
export function renderAppsButton() {
  const btn = $("sel-apps") as HTMLButtonElement;
  $("fld-apps").hidden = !status?.supported;
  const tab = state.active;
  const on = !!tab?.appsOn;
  const names = tab ? [...tab.appGrants.values()].map((g) => g.name) : [];
  btn.replaceChildren(
    icon("apps", 14, "dd-ic"),
    h("span", { class: "dd-val" }, on ? (names.length ? `${t("On")} · ${names.length}` : t("On")) : t("Off")),
    h("span", { class: "dd-chev" }, "▾"),
  );
  btn.title = !on
    ? t("Pi does not operate apps of this Mac")
    : names.length
      ? t("Allowed: {names}", { names: names.join(", ") })
      : t("Pi asks before it uses an app");
  btn.classList.toggle("set", on);
  btn.disabled = !tab;
  const any = [...state.tabs.values()].some((x) => x.appsOn);
  if (any === indicatorOn) return;
  indicatorOn = any;
  void api.indicator("apps", any).catch((e: unknown) => console.warn("apps indicator failed", e));
}

/** Wire the dropdown; `onChange` re-renders the header */
export function wireAppsButton(onChange: () => void) {
  rerender = onChange;
  void loadStatus().then(() => renderAppsButton());
  window.setInterval(tick, 5000);
  void listen(ScreenEvent.stop, () => {
    for (const tab of state.tabs.values()) if (tab.appsOn) void setApps(tab, false);
  }).catch((e: unknown) => console.warn("screen-stop failed", e));
  const btn = $("sel-apps");
  btn.addEventListener("click", async () => {
    const tab = state.active;
    if (!tab) return;
    await loadStatus();
    openMenu(btn, menuItems(tab), "right");
  });
}

function menuItems(tab: SessionTab): MenuEntry[] {
  const st = status ?? { supported: false, capture: false, control: false };
  const items: MenuEntry[] = [
    { heading: t("Apps in the background (Mac)") },
    {
      label: t("Off"),
      desc: t("Pi does not operate apps of this Mac"),
      selected: !tab.appsOn,
      onSelect: () => void setApps(tab, false),
    },
    {
      label: t("On"),
      desc: t("Pi may use apps you allow, while you go on working"),
      selected: tab.appsOn,
      onSelect: () => void setApps(tab, true),
    },
  ];
  if (tab.appsOn) {
    items.push({ separator: true }, { heading: t("Allowed apps") });
    for (const [bundle, g] of tab.appGrants)
      items.push({
        label: g.name,
        desc: t("{time} – click to take it back", { time: leftLabel(g.until, Date.now()) }),
        onSelect: () => {
          tab.appGrants.delete(bundle);
          rerender();
        },
      });
    items.push({ label: t("Allow an app …"), onSelect: () => void chooseApp(tab) });
  }
  items.push({ separator: true }, ...shotViewItems(), { separator: true });
  items.push({
    label: `${t("Screen Recording")}: ${st.capture ? t("allowed") : t("missing")}`,
    desc: st.capture ? t("Needed for screenshots") : t("Click: macOS asks – then restart PiBar"),
    disabled: st.capture,
    onSelect: () => void api.screenRequestAccess("capture"),
  });
  items.push({
    label: `${t("Accessibility")}: ${st.control ? t("allowed") : t("missing")}`,
    desc: st.control ? t("Needed to click and type") : t("Click: macOS asks – needed to operate apps"),
    disabled: st.control,
    onSelect: () => void api.appsRequestAccess(),
  });
  return items;
}

/** Allow an app before Pi asks for it: the running apps and a time */
async function chooseApp(tab: SessionTab) {
  let apps: AppInfo[];
  try {
    apps = (await api.appsList()).filter((a) => !a.blocked);
  } catch (e) {
    return toast(errMsg(e), "err");
  }
  const sel = h("select", {}, ...apps.map((a) => h("option", { value: a.bundle }, a.name))) as HTMLSelectElement;
  const ok = h("button", { class: "primary" }, t("Allow")) as HTMLButtonElement;
  const time = timeChoice(TIME_KEY, true, (m) => (ok.disabled = m === null || !apps.length));
  ok.addEventListener("click", () => {
    const app = apps.find((a) => a.bundle === sel.value);
    const minutes = time.minutes();
    if (app && minutes !== null) allow(tab, app, minutes);
    close();
  });
  const close = openModal(
    t("Allow an app"),
    h(
      "div",
      {},
      h("div", { class: "row" }, sel),
      time.el,
      h("p", { class: "hint" }, t("Apps that are not running are asked about when Pi needs them.")),
    ),
    [h("button", { class: "ghost", onclick: () => close() }, t("Cancel")), ok],
    undefined,
    "screen-modal",
  );
}

function allow(tab: SessionTab, app: AppInfo, minutes: number) {
  tab.appGrants.set(app.bundle, { name: app.name, until: appUntil(minutes, Date.now()) });
  rerender();
}

/** Every few seconds: an app whose time is over is asked about again */
function tick() {
  let changed = false;
  for (const tab of state.tabs.values()) {
    for (const name of dropExpired(tab.appGrants, Date.now())) {
      changed = true;
      toast(t("{app}: the time is over – Pi asks again.", { app: name }));
    }
  }
  if (changed) rerender();
}

// ---------- On and off ----------

/**
 * Turning it on checks the macOS permissions, installs the extension and restarts Pi (not while Pi works). Turning it
 * off takes effect at once (every request is refused); Pi restarts without the tools right away or after its run.
 */
export async function setApps(tab: SessionTab, on: boolean) {
  if (on === tab.appsOn) return;
  if (on) {
    const problem = await notReady(tab);
    if (problem) return toast(problem, "err", 10000);
  }
  tab.appsOn = on;
  tab.appGrants.clear();
  rerender();
  if (tab.streaming) {
    restartLater.add(tab);
    return;
  }
  restartLater.delete(tab);
  if (!tab.alive || tab.detached) return;
  try {
    await tab.restart();
  } catch (e) {
    return toast(errMsg(e), "err");
  }
  toast(on ? t("Pi may now use apps in the background – it asks for each one.") : t("Pi no longer uses apps."));
  rerender();
}

/** Why it cannot be turned on; "" = ready, the extension is installed */
async function notReady(tab: SessionTab): Promise<string> {
  const st = await loadStatus();
  if (!st.supported) return t("Operating apps only works in PiBar on the Mac.");
  if (!st.capture) {
    void api.screenRequestAccess("capture");
    return t("macOS: allow PiBar under Privacy & Security → Screen Recording, then restart PiBar.");
  }
  if (!st.control) {
    void api.appsRequestAccess();
    return t("macOS: allow PiBar under Privacy & Security → Accessibility, then try again.");
  }
  if (!tab.alive || tab.detached) return t("Operating apps needs a live session.");
  if (tab.planMode) return t("In Plan mode Pi only reads – switch to Build mode first.");
  if (tab.streaming) return t("Wait until Pi is done – the session restarts for this.");
  try {
    await api.appsInstall(tab.hostId);
  } catch (e) {
    return `${t("Apps")}: ${errMsg(e)}`;
  }
  return "";
}

/** A run is over: restart without the tools if they were switched off meanwhile */
export function appsSettled(tab: SessionTab) {
  if (!restartLater.delete(tab)) return;
  window.setTimeout(() => void tab.restart().catch((e) => toast(errMsg(e), "err")), 0);
}

// ---------- Requests of the extension ----------

/** A dialog request of the extension pibar-apps (not a question for the user as it is) */
export function isAppRequest(req: UiRequest): boolean {
  return req.title === APPS_TAG && (req.method === "input" || req.method === "editor");
}

/** Runs without a question, so the session on screen stays where it is */
export function isQuietAppRequest(tab: SessionTab, req: UiRequest): boolean {
  const a = isAppRequest(req) ? parseAppRequest(req) : null;
  return !!a && runsQuietly(tab.appGrants, a, Date.now());
}

/** Handle a request of the extension: ask the user for a new app, then act */
export function appRequest(tab: SessionTab, req: UiRequest) {
  queue = queue.then(() => handle(tab, req)).catch((e) => toast(errMsg(e), "err"));
}

async function handle(tab: SessionTab, req: UiRequest) {
  const pid = tab.handle;
  const reply = (value: string) =>
    void api.piReply(pid, { id: req.id, value }).catch((e) => toast(`${t("Apps")}: ${errMsg(e)}`, "err"));
  const off = "Operating apps is off in PiBar. The user can turn it on in the session header (Apps).";
  const a = parseAppRequest(req);
  if (!a) return reply(appError("PiBar could not read the request."));
  if (!tab.appsOn) return reply(appError(off));
  try {
    if (a.action === "list") return reply(appListAnswer(await api.appsList()));
    const app = await api.appsResolve(a.app);
    if (app.blocked)
      return reply(appError(`PiBar never lets Pi operate ${app.name}. Ask the user to do this step themselves.`));
    if (!appGranted(tab.appGrants, app.bundle, Date.now())) {
      const answer = await approve(tab, app, a);
      if (answer === "stop") {
        reply(appError("The user declined and turned app access off. Do not use the app tools again."));
        return void (await setApps(tab, false));
      }
      if (answer === "deny") return reply(appError(`The user declined ${app.name}. Ask what to do instead.`));
      allow(tab, app, answer);
    }
    // it may have been switched off while the question was open
    if (!tab.appsOn) return reply(appError(off));
    reply(appAnswer(app.name, a, await api.appsAct({ ...a, bundle: app.bundle })));
  } catch (e) {
    reply(appError(`Not done: ${errMsg(e)}`));
  }
}

/** The question for an app: what for, and how long. Closing it declines. */
function approve(tab: SessionTab, app: AppInfo, a: AppRequest): Promise<number | "deny" | "stop"> {
  return new Promise((resolve) => {
    void api.screenShow().catch(() => {});
    let answer: number | "deny" | "stop" = "deny";
    const pick = (v: typeof answer) => {
      answer = v;
      close();
    };
    const ok = h("button", { class: "primary" }) as HTMLButtonElement;
    const time = timeChoice(TIME_KEY, true, (m) => {
      ok.textContent = m === null ? t("Allow") : t("Allow for {time}", { time: spanLabel(m) });
      ok.disabled = m === null;
    });
    ok.addEventListener("click", () => pick(time.minutes() ?? "deny"));
    const body = h(
      "div",
      { class: "screen-ask" },
      h("p", { class: "muted" }, t("Session: {name}", { name: tab.title || t("New session") })),
      a.reason ? h("p", {}, h("strong", {}, `${t("Reason")}: `), a.reason) : null,
      h("p", {}, h("strong", {}, `${t("First step")}: `), describeApp(app.name, a)),
      h(
        "p",
        { class: "hint" },
        t(
          "Pi sees the windows of this app and may click and type in it, without asking for each step. It stays in the background; every step appears in the chat with a screenshot.",
        ),
      ),
      app.running ? null : h("p", { class: "hint" }, t("The app is not running: PiBar starts it in the background.")),
      time.el,
    );
    const close = openModal(
      t("Pi wants to use {app}", { app: app.name }),
      body,
      [
        h("button", { class: "ghost danger-text", onclick: () => pick("stop") }, t("Decline and stop")),
        h("button", { class: "ghost", onclick: () => pick("deny") }, t("Decline")),
        ok,
      ],
      () => resolve(answer),
      "screen-modal",
    );
  });
}
