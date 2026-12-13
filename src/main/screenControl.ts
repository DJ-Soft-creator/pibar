// Screen sharing and control for Pi (macOS). Per session: off / share / control (SessionTab.screenMode). The mode is
// never saved: every session starts with "off". Switching it installs the Pi extension pibar-screen on the host and
// restarts Pi, so its tools exist only while the mode is on (src-tauri/src/screen.rs sets PIBAR_SCREEN). Every request
// of the extension is shown to the user here and needs an approval: one screenshot (share) or one click, text, key or
// scroll (control). Only then does the Rust core hide PiBar, act and take the screenshot Pi gets back.
// The header shows the mode ("Screen"), the menu bar shows "🖥 Pi" while any session has it on.
import { api } from "../shared/api";
import { $, errMsg, h, openModal, toast } from "../shared/dom";
import { t, type Msg } from "../shared/i18n";
import type { UiRequest } from "../shared/piProtocol";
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

type Choice = "allow" | "region" | "deny" | "stop";

let status: ScreenStatus | null = null;
let rerender: () => void = () => {};
let indicatorOn = false;
/** Last screenshot Pi saw in a session: the approval dialog marks the click on it */
const lastShot = new WeakMap<SessionTab, ScreenShot>();
/** Sessions for which PiBar hid itself while Pi operates the Mac: PiBar comes back when the run is over */
const hiddenFor = new WeakSet<SessionTab>();
/** Switched off while Pi was working: restart (without the tools) once the run is over */
const restartLater = new WeakSet<SessionTab>();
/** Requests are handled one after another: one dialog and one action at a time */
let queue: Promise<void> = Promise.resolve();

async function loadStatus(): Promise<ScreenStatus> {
  status = await api.screenStatus().catch(() => ({ supported: false, capture: false, control: false }));
  return status;
}

// ---------- Header ----------

/** The "Screen" dropdown in the header: mode of the session on screen; hidden off macOS */
export function renderScreenButton() {
  const btn = $("sel-screen") as HTMLButtonElement;
  $("fld-screen").hidden = !status?.supported;
  const tab = state.active;
  const mode = tab?.screenMode ?? "off";
  const cur = MODES.find(([m]) => m === mode) ?? MODES[0];
  btn.replaceChildren(h("span", { class: "dd-val" }, `🖥 ${t(cur[1])}`), h("span", { class: "dd-chev" }, "▾"));
  btn.title = t(cur[2]);
  btn.classList.toggle("set", mode !== "off");
  btn.classList.toggle("screen-control", mode === "control");
  btn.disabled = !tab;
  updateIndicator();
}

/** Wire the dropdown; `onChange` re-renders the header */
export function wireScreenButton(onChange: () => void) {
  rerender = onChange;
  void loadStatus().then(() => renderScreenButton());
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

/** "🖥 Pi" in the menu bar while any open session may see the screen */
function updateIndicator() {
  const on = [...state.tabs.values()].some((x) => x.screenMode !== "off");
  if (on === indicatorOn) return;
  indicatorOn = on;
  void api.indicator("screen", on).catch((e: unknown) => console.warn("screen indicator failed", e));
}

// ---------- Mode ----------

/**
 * Switch the mode of a session. Turning it on checks the macOS permissions, installs the extension and restarts Pi
 * (not while Pi works). Turning it off takes effect at once (every request is refused); Pi restarts without the
 * tools right away, or after the run if it is working.
 */
export async function setScreenMode(tab: SessionTab, mode: ScreenMode) {
  if (mode === tab.screenMode) return;
  if (mode !== "off") {
    const st = await loadStatus();
    if (!st.supported) return toast(t("Screen sharing only works in PiBar on the Mac."), "err");
    if (!st.capture) {
      void api.screenRequestAccess("capture");
      return toast(t("macOS: allow PiBar under Privacy & Security → Screen Recording, then restart PiBar."), "err");
    }
    if (mode === "control" && !st.control) {
      void api.screenRequestAccess("control");
      return toast(t("macOS: allow PiBar under Privacy & Security → Accessibility, then try again."), "err");
    }
    if (!tab.alive || tab.detached) return toast(t("Screen sharing needs a live session."), "err");
    if (tab.streaming) return toast(t("Wait until Pi is done – the session restarts for this."), "err");
    try {
      await api.screenInstall(tab.hostId);
    } catch (e) {
      return toast(`${t("Screen")}: ${errMsg(e)}`, "err");
    }
  }
  tab.screenMode = mode;
  if (mode === "off") lastShot.delete(tab);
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
    toast(errMsg(e), "err");
  }
  toast(
    mode === "off"
      ? t("Screen sharing is off.")
      : mode === "share"
        ? t("Pi may now ask for screenshots – you approve each one.")
        : t("Pi may now operate the Mac – you approve every single action."),
  );
  rerender();
}

/** A run is over: bring PiBar back if it hid itself for Pi, restart without the tools if switched off meanwhile */
export function screenSettled(tab: SessionTab) {
  if (hiddenFor.has(tab)) {
    hiddenFor.delete(tab);
    void api.screenShow().catch(() => {});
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
  const choice = await approve(tab, a);
  if (choice === "deny") return void reply(screenAnswer(null, "The user declined this. Ask what to do instead."));
  if (choice === "stop") {
    void reply(
      screenAnswer(null, "The user declined and turned screen access off. Do not use the screen tools again."),
    );
    await setScreenMode(tab, "off");
    return;
  }
  // the mode may have changed while the dialog was open
  if (!allowedIn(tab.screenMode, a)) return void reply(screenAnswer(null, refusal(tab.screenMode)));
  const share = tab.screenMode === "share";
  try {
    const shot = await api.screenAct({ ...a, region: choice === "region" }, true, share);
    if (!share) hiddenFor.add(tab);
    lastShot.set(tab, shot);
    void reply(screenAnswer(shot));
  } catch (e) {
    hiddenFor.delete(tab);
    toast(`${t("Screen")}: ${errMsg(e)}`, "err");
    void reply(screenAnswer(null, `PiBar could not do it: ${errMsg(e)}`));
  }
}

/** The approval dialog: what Pi wants, why, where (marked on the last screenshot). Closing it declines. */
function approve(tab: SessionTab, a: ScreenAction): Promise<Choice> {
  return new Promise((resolve) => {
    // PiBar comes to the front, also when it hid itself for the previous action
    void api.screenShow().catch(() => {});
    let choice: Choice = "deny";
    const pick = (c: Choice) => {
      choice = c;
      close();
    };
    const control = tab.screenMode === "control";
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
    );
    const actions = [
      h("button", { class: "ghost danger-text", onclick: () => pick("stop") }, t("Decline and stop")),
      h("button", { class: "ghost", onclick: () => pick("deny") }, t("Decline")),
      a.action === "view" && !control
        ? h("button", { class: "ghost", onclick: () => pick("region") }, t("Choose region"))
        : null,
      h(
        "button",
        { class: "primary", onclick: () => pick("allow") },
        a.action === "view" ? t("Share screen") : t("Allow"),
      ),
    ].filter((x): x is HTMLButtonElement => !!x);
    const close = openModal(actionTitle(a), body, actions, () => resolve(choice), "screen-modal");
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
