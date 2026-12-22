// Screen sharing and control for Pi (macOS). Per session: off / share / control (SessionTab.screenMode). The mode is
// never saved: every session starts with "off". Switching it installs the Pi extension pibar-screen on the host and
// restarts Pi, so its tools exist only while the mode is on (src-tauri/src/screen.rs sets PIBAR_SCREEN). Every request
// of the extension is shown to the user here and needs an approval: one screenshot (share) or one click, text, key or
// scroll (control). Only then does the Rust core hide PiBar, act and take the screenshot Pi gets back.
// The user can allow a session to go on without questions for a while (SessionTab.screenUntil, shared/screenGrant.ts);
// when the time is over every request asks again. "Stop" in the header, the bar or the menu bar ends it at once.
// While Pi uses the screen, a red frame runs around it (glow). The header shows the mode ("Screen"), the menu bar shows "● Screen" while any session has it on.
import { emit, listen } from "@tauri-apps/api/event";
import { api } from "../shared/api";
import { $, errMsg, h, openModal, toast } from "../shared/dom";
import { icon } from "../shared/icons";
import { t, type Msg } from "../shared/i18n";
import type { UiRequest } from "../shared/piProtocol";
import {
  GRANT_PRESETS,
  grantLeft,
  grantMinutes,
  grantUntil,
  imageProblem,
  isGranted,
  minutesLabel,
  ScreenEvent,
  type GrantUnit,
  type ScreenGrant,
  type ScreenLive,
} from "../shared/screenGrant";
import {
  actionTitle,
  allowedIn,
  describeAction,
  parseScreenRequest,
  refusal,
  SCREEN_TAG,
  screenAnswer,
  type ScreenAction,
  type ScreenMode,
  type ScreenShot,
  type ScreenStatus,
} from "../shared/screenMode";
import { openMenu, type MenuEntry } from "./menu";
import type { SessionTab } from "./sessionTab";
import { state } from "./state";

const MODES: [ScreenMode, Msg, Msg][] = [
  ["off", "Off", "Pi neither sees nor operates your screen"],
  ["share", "Share", "Pi may ask for single screenshots – you approve each one, Pi tells you what to do"],
  ["control", "Control", "Pi may click, type and scroll on the Mac – every single action needs your approval"],
];

type Choice = "allow" | "while" | "region" | "deny" | "stop";

/** "Allow for …" in the approval dialog: the time chosen last is offered first (this window's localStorage) */
const DIALOG_TIME = "pibar.screen.dialogMinutes";
const DEFAULT_DIALOG_MINUTES = 15;

function dialogMinutes(): number {
  try {
    return grantMinutes(localStorage.getItem(DIALOG_TIME) ?? "", "min") ?? DEFAULT_DIALOG_MINUTES;
  } catch {
    return DEFAULT_DIALOG_MINUTES;
  }
}

function rememberDialogMinutes(minutes: number) {
  try {
    localStorage.setItem(DIALOG_TIME, String(minutes));
  } catch {
    /* only the preselection is lost */
  }
}

let status: ScreenStatus | null = null;
let rerender: () => void = () => {};
let indicatorOn = false;
/** Last screenshot Pi saw in a session: the approval dialog marks the click on it */
const lastShot = new WeakMap<SessionTab, ScreenShot>();
/** Sessions for which PiBar hid itself while Pi operates the Mac: PiBar comes back when the run is over */
const hiddenFor = new WeakSet<SessionTab>();
/** Switched off while Pi was working: restart (without the tools) once the run is over */
const restartLater = new WeakSet<SessionTab>();
/** The session the red frame around the screen is on for; null = no frame */
let glowTab: SessionTab | null = null;
/** After a single screenshot (share) the frame stays this long, so it can be noticed */
const GLOW_AFTER_SHOT = 1500;
/** Requests are handled one after another: one dialog and one action at a time */
let queue: Promise<void> = Promise.resolve();

async function loadStatus(): Promise<ScreenStatus> {
  status = await api.screenStatus().catch(() => ({ supported: false, capture: false, control: false }));
  return status;
}

/** Red frame around the screen: on from the first action Pi may do until it is done with the screen */
function glow(tab: SessionTab | null) {
  if (tab === glowTab) return;
  glowTab = tab;
  void api.screenGlow(!!tab).catch((e: unknown) => console.warn("screen_glow failed", e));
}

// ---------- Header ----------

/** The "Screen" dropdown in the header: mode of the session on screen; hidden off macOS */
export function renderScreenButton() {
  const btn = $("sel-screen") as HTMLButtonElement;
  $("fld-screen").hidden = !status?.supported;
  const tab = state.active;
  const mode = tab?.screenMode ?? "off";
  const cur = MODES.find(([m]) => m === mode) ?? MODES[0];
  const left = tab && mode !== "off" ? grantLeft(tab.screenUntil, Date.now()) : "";
  btn.replaceChildren(
    icon("screen", 14, "dd-ic"),
    h("span", { class: "dd-val" }, `${t(cur[1])}${left ? ` · ${left}` : ""}`),
    h("span", { class: "dd-chev" }, "▾"),
  );
  btn.title = left ? t("Without questions for another {time}", { time: left }) : t(cur[2]);
  btn.classList.toggle("set", mode !== "off");
  btn.classList.toggle("screen-on", mode !== "off");
  btn.disabled = !tab;
  updateIndicator();
}

/** Wire the dropdown; `onChange` re-renders the header */
export function wireScreenButton(onChange: () => void) {
  rerender = onChange;
  void loadStatus().then(() => renderScreenButton());
  // a frame left over from before the window was reloaded
  void api.screenGlow(false).catch((e: unknown) => console.warn("screen_glow failed", e));
  // the time that is left, and the end of it
  window.setInterval(tick, 5000);
  void listen(ScreenEvent.stop, () => stopScreen()).catch((e: unknown) => console.warn("screen-stop failed", e));
  void listen(ScreenEvent.request, () => broadcastScreen()).catch((e: unknown) =>
    console.warn("screen-state-request failed", e),
  );
  const btn = $("sel-screen");
  btn.addEventListener("click", async () => {
    const tab = state.active;
    if (!tab) return;
    await loadStatus();
    openMenu(btn, menuItems(tab), "right");
  });
}

function menuItems(tab: SessionTab): MenuEntry[] {
  const st = status ?? { supported: false, capture: false, control: false };
  const items: MenuEntry[] = [{ heading: t("Screen (Mac)") }];
  for (const [m, label, desc] of MODES)
    items.push({
      label: t(label),
      desc: t(desc),
      selected: m === tab.screenMode,
      onSelect: () => void setScreenMode(tab, m),
    });
  if (tab.screenMode !== "off") items.push(...timeItems(tab));
  const blind = imageProblem(tab.model);
  if (blind) {
    items.push({ separator: true });
    items.push({ label: t("This model gets no images"), desc: blind, disabled: true, onSelect: () => {} });
  }
  items.push({ separator: true });
  items.push({
    label: `${t("Screen Recording")}: ${st.capture ? t("allowed") : t("missing")}`,
    desc: st.capture ? t("Needed for screenshots") : t("Click: macOS asks – then restart PiBar"),
    disabled: st.capture,
    onSelect: () => void api.screenRequestAccess("capture"),
  });
  items.push({
    label: `${t("Accessibility")}: ${st.control ? t("allowed") : t("missing")}`,
    desc: st.control ? t("Needed to click and type") : t("Click: macOS asks – needed for Control"),
    disabled: st.control,
    onSelect: () => void api.screenRequestAccess("control"),
  });
  items.push({
    label: t("Switching restarts the session"),
    desc: t("Pi gets the screen tools only while the mode is on"),
    disabled: true,
    onSelect: () => {},
  });
  return items;
}

/** Menu entries for the time without questions: ask every time, the presets and a time of one's own */
function timeItems(tab: SessionTab): MenuEntry[] {
  const left = grantLeft(tab.screenUntil, Date.now());
  const grant = (minutes: number) => void setScreenMode(tab, tab.screenMode, minutes);
  return [
    { separator: true },
    { heading: left ? t("Without questions for another {time}", { time: left }) : t("Allow without questions") },
    { label: t("Ask every time"), selected: !left, onSelect: () => grant(0) },
    ...GRANT_PRESETS.map((m) => ({ label: minutesLabel(m), onSelect: () => grant(m) })),
    { label: t("Own time…"), onSelect: () => askTime(grant) },
  ];
}

/** Dialog for a time of one's own, in minutes or hours */
function askTime(grant: (minutes: number) => void) {
  const value = h("input", { type: "number", min: "1", step: "any", value: "45" }) as HTMLInputElement;
  const unit = h(
    "select",
    {},
    h("option", { value: "min" }, t("minutes")),
    h("option", { value: "h" }, t("hours")),
  ) as HTMLSelectElement;
  const ok = () => {
    const minutes = grantMinutes(value.value, unit.value as GrantUnit);
    if (minutes === null) return toast(t("Enter a time, e.g. 45 minutes."), "err");
    close();
    grant(minutes);
  };
  value.addEventListener("keydown", (e) => e.key === "Enter" && ok());
  const close = openModal(
    t("Allow without questions"),
    h(
      "div",
      {},
      h("div", { class: "row" }, value, unit),
      h("p", { class: "hint" }, t("Until then Pi acts without asking. You can stop it here or in the menu bar.")),
    ),
    [
      h("button", { class: "ghost", onclick: () => close() }, t("Cancel")),
      h("button", { class: "primary", onclick: ok }, t("Allow")),
    ],
  );
}

/** The sessions that may see or operate the screen, for the quick bar */
function broadcastScreen() {
  const live: ScreenLive[] = [...state.tabs.values()]
    .filter((x) => x.screenMode !== "off")
    .map((x) => ({ title: x.title, mode: x.screenMode, until: x.screenUntil }));
  void emit(ScreenEvent.state, live).catch((e: unknown) => console.warn("screen-state failed", e));
}

/** Every few seconds: a time that is over goes back to asking, and the header counts down */
function tick() {
  // the run ended without a word (Pi was closed, the connection broke): no frame without a run
  if (glowTab && !glowTab.streaming) glow(null);
  let shown = false;
  for (const tab of state.tabs.values()) {
    if (!tab.screenUntil) continue;
    shown = true;
    if (isGranted(tab.screenUntil, Date.now())) continue;
    tab.screenUntil = 0;
    toast(t("{name}: the time is over – Pi asks again before every screen action.", { name: tab.title }));
    broadcastScreen();
  }
  if (shown) renderScreenButton();
}

/** Stop in the menu bar or the quick bar: no session sees or operates the screen any more */
function stopScreen() {
  glow(null);
  for (const tab of state.tabs.values()) {
    if (tab.screenMode === "off") continue;
    // PiBar hid itself for this run: it comes back now, not only when Pi is done
    if (hiddenFor.delete(tab)) void api.screenRestore().catch(() => {});
    void setScreenMode(tab, "off");
  }
}

/** "● Screen" in the menu bar while any open session may see the screen */
function updateIndicator() {
  const on = [...state.tabs.values()].some((x) => x.screenMode !== "off");
  if (on === indicatorOn) return;
  indicatorOn = on;
  void api.indicator("screen", on).catch((e: unknown) => console.warn("screen indicator failed", e));
}

// ---------- Mode ----------

/** Switch the mode from the header: a problem is shown as a toast */
export async function setScreenMode(tab: SessionTab, mode: ScreenMode, minutes = 0) {
  const problem = await grantScreen(tab, { mode, minutes });
  if (problem) toast(problem, "err");
}

/**
 * Switch the mode of a session and the time without questions; returns why it did not work ("" = done). A new time
 * for the same mode applies at once, without a restart. Turning it on checks the macOS permissions, installs the extension and restarts Pi
 * (not while Pi works). Turning it off takes effect at once (every request is refused); Pi restarts without the
 * tools right away, or after the run if it is working.
 */
export async function grantScreen(tab: SessionTab, { mode, minutes }: ScreenGrant): Promise<string> {
  const allow = () => {
    tab.screenUntil = mode === "off" ? 0 : grantUntil(minutes, Date.now());
    broadcastScreen();
  };
  if (mode === tab.screenMode) {
    allow();
    rerender();
    return "";
  }
  if (mode !== "off") {
    const st = await loadStatus();
    if (!st.supported) return t("Screen sharing only works in PiBar on the Mac.");
    if (!st.capture) {
      void api.screenRequestAccess("capture");
      return t("macOS: allow PiBar under Privacy & Security → Screen Recording, then restart PiBar.");
    }
    if (mode === "control" && !st.control) {
      void api.screenRequestAccess("control");
      return t("macOS: allow PiBar under Privacy & Security → Accessibility, then try again.");
    }
    if (!tab.alive || tab.detached) return t("Screen sharing needs a live session.");
    if (tab.streaming) return t("Wait until Pi is done – the session restarts for this.");
    try {
      await api.screenInstall(tab.hostId);
    } catch (e) {
      return `${t("Screen")}: ${errMsg(e)}`;
    }
  }
  tab.screenMode = mode;
  allow();
  if (mode === "off") {
    lastShot.delete(tab);
    if (glowTab === tab) glow(null);
  }
  rerender();
  if (tab.streaming) {
    restartLater.add(tab);
    return "";
  }
  restartLater.delete(tab);
  if (!tab.alive || tab.detached) return "";
  try {
    await tab.restart();
  } catch (e) {
    return errMsg(e);
  }
  const blind = mode === "off" ? "" : imageProblem(tab.model);
  if (blind) toast(blind, "err", 15000);
  else if (minutes && mode !== "off")
    toast(t("Pi may use the screen for {time} without asking.", { time: minutesLabel(minutes) }));
  else
    toast(
      mode === "off"
        ? t("Screen sharing is off.")
        : mode === "share"
          ? t("Pi may now ask for screenshots – you approve each one.")
          : t("Pi may now operate the Mac – you approve every single action."),
    );
  rerender();
  return "";
}

/** A run is over: bring PiBar back if it hid itself for Pi, restart without the tools if switched off meanwhile */
export function screenSettled(tab: SessionTab) {
  if (glowTab === tab) glow(null);
  if (hiddenFor.has(tab)) {
    hiddenFor.delete(tab);
    void api.screenRestore().catch((e: unknown) => console.warn("screen_restore failed", e));
  }
  if (restartLater.has(tab)) {
    restartLater.delete(tab);
    window.setTimeout(() => void tab.restart().catch((e) => toast(errMsg(e), "err")), 0);
  }
}

// ---------- Requests of the extension ----------

/** A dialog request of the extension pibar-screen (not a question for the user as it is) */
export function isScreenRequest(req: UiRequest): boolean {
  return req.title === SCREEN_TAG && (req.method === "input" || req.method === "editor");
}

/** Handle a request of the extension: refuse it (mode), or ask the user and act only after the approval */
export function screenRequest(tab: SessionTab, req: UiRequest) {
  queue = queue.then(() => handle(tab, req)).catch((e) => toast(errMsg(e), "err"));
}

async function handle(tab: SessionTab, req: UiRequest) {
  const pid = tab.handle;
  const reply = (value: string) =>
    api.piReply(pid, { id: req.id, value }).catch((e) => toast(`${t("Screen")}: ${errMsg(e)}`, "err"));
  const a = parseScreenRequest(req);
  if (!a) return void reply(screenAnswer(null, "PiBar could not read the request."));
  if (!allowedIn(tab.screenMode, a)) return void reply(screenAnswer(null, refusal(tab.screenMode)));
  // an allowed time covers what the mode allows; otherwise the user decides about this one request
  const { choice, minutes } = isGranted(tab.screenUntil, Date.now())
    ? { choice: "allow" as Choice, minutes: 0 }
    : await approve(tab, a);
  if (choice === "deny") return void reply(screenAnswer(null, "The user declined this. Ask what to do instead."));
  if (choice === "stop") {
    void reply(
      screenAnswer(null, "The user declined and turned screen access off. Do not use the screen tools again."),
    );
    await setScreenMode(tab, "off");
    return;
  }
  if (choice === "while") await setScreenMode(tab, tab.screenMode, minutes);
  // the mode may have changed while the dialog was open
  if (!allowedIn(tab.screenMode, a)) return void reply(screenAnswer(null, refusal(tab.screenMode)));
  const share = tab.screenMode === "share";
  glow(tab);
  try {
    const shot = await api.screenAct({ ...a, region: choice === "region" }, true, share);
    if (!share) hiddenFor.add(tab);
    lastShot.set(tab, shot);
    if (share) window.setTimeout(() => glowTab === tab && glow(null), GLOW_AFTER_SHOT);
    void reply(screenAnswer(shot));
  } catch (e) {
    hiddenFor.delete(tab);
    if (glowTab === tab) glow(null);
    toast(`${t("Screen")}: ${errMsg(e)}`, "err");
    void reply(screenAnswer(null, `PiBar could not do it: ${errMsg(e)}`));
  }
}

/** Time without questions in the approval dialog: the presets of the header menu or a time of one's own */
function timeChoice(changed: (minutes: number | null) => void) {
  const start = dialogMinutes();
  let own = !GRANT_PRESETS.includes(start);
  let preset = own ? DEFAULT_DIALOG_MINUTES : start;
  const value = h("input", { type: "number", min: "1", step: "any", value: String(start) }) as HTMLInputElement;
  const unit = h(
    "select",
    {},
    h("option", { value: "min" }, t("minutes")),
    h("option", { value: "h" }, t("hours")),
  ) as HTMLSelectElement;
  const ownRow = h("span", { class: "grant-own" }, value, unit);
  const minutes = () => (own ? grantMinutes(value.value, unit.value as GrantUnit) : preset);
  const chip = (label: string, on: () => boolean, choose: () => void) => {
    const el = h("button", { type: "button", class: "grant-chip", onclick: () => (choose(), draw()) }, label);
    return { el, on };
  };
  const chips = [
    ...GRANT_PRESETS.map((m) =>
      chip(
        minutesLabel(m),
        () => !own && preset === m,
        () => {
          own = false;
          preset = m;
        },
      ),
    ),
    chip(
      t("Own time…"),
      () => own,
      () => {
        own = true;
        setTimeout(() => value.select(), 0);
      },
    ),
  ];
  const draw = () => {
    for (const c of chips) {
      c.el.classList.toggle("on", c.on());
      c.el.setAttribute("aria-pressed", String(c.on()));
    }
    ownRow.hidden = !own;
    const m = minutes();
    if (m !== null) rememberDialogMinutes(m);
    changed(m);
  };
  value.addEventListener("input", draw);
  unit.addEventListener("change", draw);
  const el = h(
    "div",
    { class: "grant-time" },
    h("span", { class: "muted" }, t("Without questions for:")),
    ...chips.map((c) => c.el),
    ownRow,
  );
  draw();
  return { el, minutes };
}

/** The approval dialog: what Pi wants, why, where (marked on the last screenshot). Closing it declines. */
function approve(tab: SessionTab, a: ScreenAction): Promise<{ choice: Choice; minutes: number }> {
  return new Promise((resolve) => {
    // PiBar comes to the front, also when it hid itself for the previous action
    void api.screenShow().catch(() => {});
    let choice: Choice = "deny";
    const pick = (c: Choice) => {
      choice = c;
      close();
    };
    const control = tab.screenMode === "control";
    const allowFor = h("button", { class: "ghost", onclick: () => pick("while") });
    const time = timeChoice((minutes) => {
      allowFor.textContent =
        minutes === null ? t("Allow for a while") : t("Allow for {time}", { time: minutesLabel(minutes) });
      allowFor.disabled = minutes === null;
    });
    const body = h(
      "div",
      { class: "screen-ask" },
      h("p", { class: "muted" }, t("Session: {name}", { name: tab.title || t("New session") })),
      a.reason ? h("p", {}, h("strong", {}, `${t("Reason")}: `), a.reason) : null,
      h("p", {}, describeAction(a)),
      a.action === "type" ? h("pre", { class: "screen-text" }, a.text ?? "") : null,
      preview(a, lastShot.get(tab)),
      h(
        "p",
        { class: "hint" },
        a.action === "view"
          ? control
            ? t("PiBar hides itself for this and stays hidden while Pi works; it comes back for the next question.")
            : t("PiBar hides itself for a moment, takes the screenshot and comes back.")
          : t("After your approval PiBar hides itself, does exactly this and Pi gets a new screenshot."),
      ),
      time.el,
    );
    const actions = [
      h("button", { class: "ghost danger-text", onclick: () => pick("stop") }, t("Decline and stop")),
      h("button", { class: "ghost", onclick: () => pick("deny") }, t("Decline")),
      a.action === "view" && !control
        ? h("button", { class: "ghost", onclick: () => pick("region") }, t("Choose region"))
        : null,
      allowFor,
      h(
        "button",
        { class: "primary", onclick: () => pick("allow") },
        a.action === "view" ? t("Share screen") : t("Allow"),
      ),
    ].filter((x): x is HTMLButtonElement => !!x);
    const close = openModal(
      actionTitle(a),
      body,
      actions,
      () => resolve({ choice, minutes: time.minutes() ?? 0 }),
      "screen-modal",
    );
  });
}

/** Click or scroll point on the last screenshot (red mark); a note if Pi has not seen the screen yet */
function preview(a: ScreenAction, shot: ScreenShot | undefined): HTMLElement | null {
  if (a.action !== "click" && a.action !== "scroll") return null;
  if (!shot || !a.imgW || !a.imgH || a.x === undefined || a.y === undefined)
    return h("p", { class: "hint" }, t("No screenshot of this session to show the point on."));
  const mark = h("span", { class: "screen-mark" });
  mark.style.left = `${(a.x / a.imgW) * 100}%`;
  mark.style.top = `${(a.y / a.imgH) * 100}%`;
  return h(
    "div",
    { class: "screen-preview" },
    h("img", { src: `data:${shot.mimeType};base64,${shot.data}`, alt: t("Last screenshot") }),
    mark,
  );
}
