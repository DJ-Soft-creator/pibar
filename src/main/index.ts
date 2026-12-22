// Entry point of the main window (index.html). Loads settings, wires the modules
// and routes events from the Rust core to the right session.
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/inter/wght-italic.css";
import "./styles.css";
import { emit, listen } from "@tauri-apps/api/event";
import { api, QuickSubmit } from "../shared/api";
import type { PiEvent } from "../shared/piProtocol";
import { exitTargetsTab } from "../shared/exitGuard";
import { cleanBar } from "../shared/barTarget";
import { errMsg, toast } from "../shared/dom";
import { getLang, setLang, t, translateDom } from "../shared/i18n";
import { applyTheme } from "../shared/theme";
import { applyChatColors, wireChatColors } from "./colors";
import { createCollector } from "./collector";
import { applyUiPrefs, wireChatView } from "./chatView";
import { wireFiles } from "./files";
import { wireLayout } from "./layout";
import { wireTerminal } from "./terminal";
import { wireSessionSelect } from "./sessionSelect";
import { hangUp, inCall, setBarCall } from "./callMode";
import { broadcastActive, handleQuick, openTarget, prepareTab } from "./quickBridge";
import { callSubmit, createQuickCall } from "./quickCall";
import { onConfigSaved } from "./configSync";
import { startReminderClock } from "./reminders";
import { restoreOpenTabs } from "./sessionTabs";
import { wireSearch } from "./search";
import { wireToolbarJournal } from "./toolbarJournal";
import { loadAllSessions, refreshSessionLists, renderHosts, restoreLastSession } from "./sessions";
import { syncAfterExit, wireSessionSync } from "./sessionSync";
import { updateBadge, wireActivity } from "./activity";
import { renderQuickActions } from "./quickActions";
import { wireConfigAutoSync } from "./configExchange";
import { adoptClosedFolders } from "./projectFolders";
import type { SessionTab } from "./sessionTab";
import { CHOICE, choiceToSend, readChoice } from "../quick/choice";
import { state } from "./state";

async function init() {
  state.config = await api.getConfig();
  state.config.reminders ??= [];
  applyTheme(state.config.ui.theme);
  wireChatColors();
  applyChatColors();
  setLang(state.config.ui.language);
  translateDom();
  api.setLanguage(getLang()).catch(() => {});
  // A fresh window has no open sessions: stop Pi processes left over from a reload
  await api.piCloseAll().catch(() => {});
  await api.termCloseAll().catch(() => {});

  wireLayout();
  wireToolbarJournal();
  wireSearch();
  wireSessionSelect();
  wireChatView();
  applyUiPrefs();
  renderQuickActions();
  adoptClosedFolders(); // saved by the first stamp of wireConfigAutoSync below
  renderHosts();
  wireFiles();
  wireTerminal();
  // two-way sync of names, colours, groups and projects with the webapp; redraws the list when it brings changes
  wireConfigAutoSync(renderHosts);

  // Pi events (from src-tauri/src/pi.rs) go to the session with that process handle
  await listen<{ handle: number; event: PiEvent }>("pi-event", (e) => {
    state.tabsByHandle.get(e.payload.handle)?.onEvent(e.payload.event);
  });
  await listen<{ handle: number; stderr: string }>("pi-exit", (e) => {
    const tab = state.tabsByHandle.get(e.payload.handle);
    // only the tab that still owns this handle ends here – a restart drops the old handle first, so its
    // late pi-exit (Rust kills asynchronously) cannot mark the new, living Pi as stopped
    if (!exitTargetsTab(tab, e.payload.handle)) return;
    tab.onExit(e.payload.stderr);
    void syncAfterExit(tab);
  });

  // Quick bar
  await listen<QuickSubmit>("quick-submit", (e) =>
    handleQuick(e.payload).then(
      // the notes the message carried leave the store only now that it really went out (rule 2a/2c: the bar's
      // emit is fire-and-forget, so it never removes them itself); a failed removal keeps them for the next try
      () => collector.dropTaken(e.payload.taken).catch((err: unknown) => toast(errMsg(err), "err")),
      (err: unknown) => {
        toast(errMsg(err), "err");
        // the bar is empty and closed by now: it gets the text back (notes that went along are still in the store)
        const text = e.payload.taken?.length ? "" : e.payload.text;
        void emit("quick-failed", { text, msg: errMsg(err) }).catch((x: unknown) => console.warn("quick-failed", x));
      },
    ),
  );
  await listen("quick-request-active", () => broadcastActive());
  // The quick bar's call (P7): the bar runs its own CallController, this window answers it – the target is
  // resolved here (openTarget), the text goes out without showMain and the answer travels back over tab.call
  createQuickCall({
    emit: (event, payload) => emit(event, payload),
    listen: <T>(event: string, fn: (payload: T) => void) =>
      listen<T>(event, (e) => fn(e.payload)).then(() => undefined),
    open: (target) => openTarget(callSubmit(target, "")).then((opened) => opened.tab),
    prepare: (tab, { choice, screen }) => prepareTab(tab as SessionTab, { ...choice, screen }),
    inCall,
    hangUp,
    setBarCall,
  }).wire();

  // The quick bar's collector (P8, spec 2.6): the notes live in THIS window's localStorage, the timer sends
  // what is due through the bar target resolution (openTarget) without showMain, and the bar only draws
  // what collector-state says. A failed send keeps every entry and is tried again every minute.
  const collector = createCollector({
    bar: () => cleanBar(state.config.ui.bar),
    emit: (event, payload) => emit(event, payload),
    listen: <T>(event: string, fn: (payload: T) => void) =>
      listen<T>(event, (e) => fn(e.payload)).then(() => undefined),
    // the same target resolution a normal bar send uses, without pulling the main window to the front
    send: async (target, text) => {
      const { tab } = await openTarget(callSubmit(target, text));
      // the model picked in the bar counts for its notes too (both windows share the storage); a session picked by
      // hand keeps its own
      const own = target.kind === "session" || target.kind === "tab" || target.kind === "active";
      const choice = own ? null : readChoice(localStorage.getItem(CHOICE));
      if (choice) await prepareTab(tab, choiceToSend(choice, state.config.presets ?? [], null));
      tab.readNext = true; // "answers to quick bar messages", like a normal send from the bar
      await tab.send(text);
    },
    note: (msg) => toast(msg, "err", 20000),
  });
  collector.wire();
  await collector.onStart();
  // the minutes to wait are read from the settings: the bar's countdown follows a change right away
  onConfigSaved(() => void collector.refresh().catch((e) => console.warn("collector refresh failed", e)));

  // open sessions follow what other devices write into them (webapp, another PiBar)
  wireSessionSync(refreshSessionLists);
  startReminderClock();
  wireActivity();
  window.addEventListener("pibar-activity", () => renderHosts());
  warnQuickBar();
  api
    .configLoadError()
    .then((e) => e && toast(e, "err", 30000))
    .catch(() => {});
  await loadAllSessions();
  // unread marks kept in the session meta are there again: show them on the Dock icon too
  updateBadge();
  // the session that was open when PiBar was closed comes back with its model and context mode (session meta)
  await restoreLastSession();
  // the tab bar shows the sessions pinned as a tab (SessionMeta.tabPin, sessionTabs.ts)
  restoreOpenTabs();
}

/** The quick bar cannot open if its shortcut is taken or the double tap lacks the macOS permission: say so */
function warnQuickBar() {
  api
    .hotkeyStatus()
    .then((s) => s.error && toast(s.error, "err", 15000))
    .catch(() => {});
  if ((state.config.ui.doubleTap ?? "option") === "off") return;
  // the keyboard listener starts in the background: ask a moment later
  setTimeout(() => {
    api
      .doubleTapStatus()
      .then(
        (st) =>
          st === "permission" &&
          toast(
            t(
              "Double tap: macOS permission missing. System Settings → Privacy & Security → Input Monitoring: remove PiBar (−), add it again, restart PiBar.",
            ),
            "err",
            20000,
          ),
      )
      .catch(() => {});
  }, 3000);
}

init().catch((e) => toast(`${t("Start failed")}: ${errMsg(e)}`, "err", 15000));
