# Changelog

All notable changes to PiBar. Format after [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions follow
[Semantic Versioning](https://semver.org/).

## [2.0.1] - 2026-12-12

The 2.0.1 entry is written as a **review document** for an external check, not only as a list of changes: every
function names its spec number, files, package, commit and how far it is verified.

### Summary

The quick bar becomes a journal. During the day everything lands in **one session per day** (e.g.
`2026-12-11_Journal`) as text, dictation or phone call; the bar can point at a day session, the last session, always
a new one or a chosen one, optionally with a second (alternative) target; it can be pinned, has its own call shortcut,
and can collect notes and send them together. The phone control (call mode) gains pause/play, a lockable
push-to-talk, long recordings in segments and a recording indicator. Notifications can be set per session and per
project (desktop and webapp), and the webapp gets a journal button. Without any new setting the bar behaves as in
2.0.0 (only the pin button is new and always visible).

### Basis and branch

- **Branch:** `feat/journal-bar-2.0.1-Claude_Sonnet`. **Base:** `89c3cf2` = v2.0.0 plus call mode and project folders.
  The tag `v2.0.0` (`05ee68b`) does not contain the call mode that the plan assumes as existing; it sits in the commits
  `90618a4`, `bce6cdd`, `89c3cf2` of `webapp-rebuild`. Not taken over: the changelog commit `130c2dd` and everything
  from the branch `feat/journal-bar`. (Source: `metadata.md`, "Basis-Entscheidung".)
- **Changed:** 92 files, 10417 insertions, 974 deletions between `89c3cf2` and the last feature commit `e4ef50e`
  (`git diff --stat 89c3cf2..e4ef50e`), plus the documentation commit P10 that contains this entry.
- Version 2.0.1 in `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`,
  `src-tauri/Cargo.lock`, `README.md`, `README.de.md` (`npm run check:version`).

### Read this first (status of the verification)

- **No Rust code of the Tauri crate was compiled.** In the build environment the crate does not build (`gdk-3.0`
  missing, no root). Only `cargo fmt` ran on everything; throwaway crates with copies of `config.rs`, `doubletap.rs`
  and `indicator.rs` ran their tests and `clippy` green. `lib.rs`, `quick.rs` and all macOS parts (event tap, menu bar,
  windows) are **not compiled and not tested**. Run `scripts/rust-manual-check.sh` on the Mac.
- **Nothing was checked in the running app** (desktop or webapp in a browser, microphone, push to a phone). Items
  marked `automatisiert` are logic covered by unit tests; items marked `offen – manuell` still need a person.
- TypeScript, Vitest and webapp tests, lint, format, codemap and version checks were run (see "Checks run").

### How to review

1. `git log 89c3cf2..HEAD` (nine feature commits P1 to P9, then the documentation commit P10); `git show <hash>` per
   package.
2. `npm run check` (needs the Tauri crate to build, so on the Mac) or at least `npm run check:web`,
   `cd webapp && npm run check`.
3. Read `docs/JOURNAL_BAR_TESTPROTOKOLL.md` (the 14 manual points, with tests named per point and the open parts) and
   run `scripts/rust-manual-check.sh` on the Mac.
4. Go through the review checklist at the end of this entry, then the section "Deviations from the plan".
5. Decision record: `docs/adr/0008-bar-as-journal.md`; code map: `docs/CODEMAP.md` (sections "Quick bar" and "Where do
   I change what?").

### Functions

Test file names are given as `automatisiert` evidence; everything about real windows, audio, keys and push is
`offen – manuell`.

#### 2.1 Data model (types, config, sync)

- **What:** `BarTarget`, `BarCfg` (`ui.bar`: standard and alternative target, collecting, show main window, pinned, call
  tap), `DailyCfg` (`Project.daily`: name pattern, switch time, night rule), `Project.notify`, `SessionMeta.notify`,
  `QuickTarget` kinds `bar` and `tab`; repair of broken values (`cleanBar`, `cleanDaily`).
- **Shell:** Desktop (TypeScript), Rust (`config.rs`), Webapp (sync of the new fields).
- **Main files:** `src/shared/api.ts`, `src/shared/barTarget.ts`, `src/shared/daily.ts`,
  `src/shared/subprojects.ts`, `src-tauri/src/config.rs`.
- **Package/commit:** P1 `b19f586`.
- **Status:** `automatisiert`: `src/shared/barTarget.test.ts`, `src/shared/daily.test.ts`,
  `src/shared/subprojects.test.ts`, `src/shared/metaSync.test.ts`, `webapp/test/desktopSync.test.ts`; Rust tests of
  `config.rs` only in a throwaway crate. `offen – manuell`: a real old `config.json` on the Mac.

#### 2.2 Journal day and night rule

- **What:** name of a day session from the pattern, which day an input belongs to (switch time, night rule `ask` /
  `keep` / `new`; the question only if yesterday's session exists), finding the session by its name.
- **Shell:** shared by Desktop and Webapp (pure functions).
- **Main files:** `src/shared/daily.ts`, `src/shared/barDay.ts`.
- **Package/commit:** P1 `b19f586` (`daily.ts`), P6 `575a84e` (`barDay.ts`, the bar's view of it).
- **Status:** `automatisiert`: `src/shared/daily.test.ts`, `src/shared/barDay.test.ts`. `offen – manuell`: the question
  in the bar at night (point 3 of the test protocol).

#### 2.3 Targets of the bar

- **What:** settings section "PiBar" (standard target, optional alternative, collecting, show main window), editor for
  the day sessions of a project, resolution of a target in the main window (day session: open tab, placeholder
  without file, host's session list, create), target picker in the bar with `⇄`, night question, "pick" blocks sending,
  nothing is lost when the main window cannot send (`quick-failed`, the bar restores text and attachments).
- **Shell:** Desktop (main window and quick window).
- **Main files:** `src/shared/barResolve.ts`, `src/main/barTargets.ts`, `src/main/barTargetSettings.ts`,
  `src/main/dailyEditor.ts`, `src/main/quickBridge.ts`, `src/quick/targets.ts`, `src/quick/night.ts`,
  `src/quick/submit.ts`, `src/shared/barView.ts`, `src/shared/barDay.ts` (the quick window was split from one
  627-line `src/quick/index.ts` into `state`, `window`, `models`, `attach`, `targets`, `lists`, `lastSession`, `night`,
  `submit`).
- **Package/commit:** P5 `9fd5954` (settings, resolution), P6 `575a84e` (bar surface).
- **Status:** `automatisiert`: `src/shared/barResolve.test.ts`, `src/main/barTargets.test.ts`,
  `src/shared/barView.test.ts`, `src/shared/barDay.test.ts`. `offen – manuell`: the bar's appearance and behaviour
  (test protocol points 1, 2, 4, 5).

#### 2.4 Phone control (shared: main window, bar, webapp)

- **What:** pause/play in every phase, lockable push-to-talk (🔒), hang up with ✕ (what was said becomes a draft),
  recording indicator (red dot, time, `🎙` in the menu bar), long recordings cut into segments and transcribed in the
  background, "still there?" question after 30 minutes locked (+5 minutes to answer, then a draft), reading aloud
  can be paused (sentence queue).
- **Shell:** Desktop, Webapp, Rust (menu bar indicator `indicator.rs`, command `indicator_set` in `lib.rs`).
- **Main files:** `src/shared/call.ts`, `src/shared/callSegments.ts`, `src/shared/callRecording.ts`,
  `src/shared/callMic.ts`, `src/shared/callVad.ts`, `src/shared/speechQueue.ts`, `src/shared/voice.ts`,
  `src/shared/callBar.ts`, `src/main/callMode.ts`, `webapp/client/src/voiceInput.ts`,
  `webapp/client/src/views/chatCall.ts`, `src-tauri/src/indicator.rs`.
- **Package/commit:** P2 `8a420db`.
- **Status:** `automatisiert`: `src/shared/callControl.test.ts`, `src/shared/callSegments.test.ts`,
  `src/shared/speechQueue.test.ts`, `src/shared/voice.test.ts`; `indicator.rs` tests only in a throwaway crate.
  `offen – manuell`: microphone, reading aloud (WebKit `resume()`), menu bar (test protocol points 8, 9, 10).

#### 2.5 Bar window: pin, call shortcut, call in the bar

- **What:** 📌 keeps the bar open on focus loss (Esc and shortcut still hide it); a second double tap
  `ui.bar.callTap` (e.g. right ⌥) starts or ends a call to the selected target, refused in the settings if it
  conflicts with the bar's double tap; the bar's 📞 button, big "Start call" button when the audio is blocked, one call
  at a time across main window and bar; the first utterance resolves the target in the main window (a call without
  speaking creates nothing); the quick window is not throttled in the background.
- **Shell:** Desktop and Rust (`doubletap.rs`, `quick.rs`, `lib.rs`, `tauri.conf.json`).
- **Main files:** `src-tauri/src/doubletap.rs`, `src-tauri/src/quick.rs`, `src-tauri/src/lib.rs`,
  `src/main/barSettings.ts`, `src/shared/quickCall.ts`, `src/quick/call.ts`, `src/main/quickCall.ts`,
  `src/main/callSlot.ts`, `src-tauri/tauri.conf.json`.
- **Package/commit:** P4 `09a4492` (second double tap, pin, `barSettings.ts`), P7 `c467cb8` (call in the bar).
- **Status:** `automatisiert`: `src/shared/quickCall.test.ts`, `src/shared/barTarget.test.ts` (conflict rule);
  `doubletap.rs` tests only in a throwaway crate. `offen – manuell`: real keys, window behaviour, `quick-call`, pin after
  restart (test protocol points 6, 7, 9, 14). `lib.rs` and `quick.rs` not compiled.

#### 2.6 Collecting notes (desktop bar only)

- **What:** `ui.bar.collect` (off/on, minutes): Enter stores a note, ⌘Enter sends everything of the target now, dictation
  collects, an attachment goes at once with the collection of its target, notes are sent together `minutes` after the
  last note per target as "Collected notes (n)", countdown line with list, kept in `localStorage` (survives a restart),
  retry every minute after a failure, due notes are sent at start. Calls never go into the collection.
- **Shell:** Desktop (main window keeps the store, the bar shows it).
- **Main files:** `src/shared/collectRules.ts`, `src/shared/collector.ts`, `src/main/collector.ts`,
  `src/quick/collect.ts`, `src/shared/voice.ts` (hook `onDictated`), `src/main/quickBridge.ts`.
- **Package/commit:** P8 `e4ef50e`.
- **Status:** `automatisiert`: `src/shared/collectRules.test.ts`, `src/shared/collector.test.ts`. `offen – manuell`:
  countdown line, list, dictation, restart (test protocol point 11).

#### 2.7 Notification per session and project (desktop and webapp)

- **What:** effective value session, then project (subprojects inherit), then default; "on" notifies even when
  `ui.notifyDone` is off and pushes even if the session was never open on the phone, "off" is silent (no sound, no
  push); check box in the new-session dialog (stored only if it deviates), field in the project dialog, entry in the
  session menu (desktop) and session sheet (webapp); web push rules in the server.
- **Shell:** Desktop and Webapp (client and server).
- **Main files:** `src/main/activity.ts`, `src/main/sessions.ts`, `src/main/sessionGroups.ts`,
  `src/main/projectDialog.ts`, `src/shared/sessionStartMeta.ts`, `webapp/client/src/views/newSession.ts`,
  `webapp/client/src/views/sessionsSheet.ts`, `webapp/client/src/views/sessionsProjectDialog.ts`,
  `webapp/src/server/notifyPolicy.ts`, `webapp/src/server/push.ts`.
- **Package/commit:** P3 `7ea0d87`.
- **Status:** `automatisiert`: `src/shared/sessionStartMeta.test.ts`, `src/shared/barTarget.test.ts` (resolution order),
  `webapp/test/notifyPolicy.test.ts`, `webapp/test/push.test.ts`. `offen – manuell`: desktop notification and sound, real
  push to a phone, dialogs (test protocol point 12).

#### 2.8 Webapp: journal button

- **What:** `📓 Journal` and `📞` in the head of the sessions view, only if a project has `daily`; opens or creates today's
  day session (night question as a sheet, choice if several journal projects), `📞` also starts the call (iOS fallback
  button "Start call"); journal fields in the project dialog.
- **Shell:** Webapp (client).
- **Main files:** `webapp/client/src/views/journal.ts`, `webapp/client/src/views/journalLogic.ts`,
  `webapp/client/src/views/sessions.ts`, `webapp/client/src/views/sessionsProjectDialog.ts`,
  `webapp/client/src/views/chatCall.ts`, `webapp/client/src/views/sessionsUi.ts`.
- **Package/commit:** P9 `fd24d2b`.
- **Status:** `automatisiert`: `webapp/test/journalLogic.test.ts`. `offen – manuell`: not run in a browser (test protocol
  point 13).

### Packages

Model of all sub-sessions: Claude Sonnet 5.5, same as the parent session; only the thinking level varied (low, medium,
high, extra = xhigh; "low" was not used). Tokens = total use reported by the system for the sub-session, duration =
run time of the sub-session (source: `metadata.md`, measured by the main session).

| Package | Wave | Thinking | Commit | Tokens | Duration |
| --- | --- | --- | --- | --- | --- |
| P1 Foundation | 1 | high | `b19f586` | 203,656 | 9 min 31 s |
| P4 Call shortcut, pin | 2 | high | `09a4492` | 140,772 | 3 min 17 s |
| P3 Notification | 2 | high | `7ea0d87` | 176,732 (161,200 + 15,532) | 7 min 41 s + 3 min 12 s |
| P2 Phone control | 2 | extra (xhigh) | `8a420db` | 384,124 (219,719 + 164,405) | 20 min 58 s + 21 min 28 s |
| P9 Webapp journal | 3 | medium | `fd24d2b` | 136,277 | 3 min 37 s |
| P5 Bar targets, resolution | 3 | extra (xhigh) | `9fd5954` | 254,898 | 11 min 7 s |
| P6 Bar surface | 4 | high | `575a84e` | 218,328 | 10 min 22 s |
| P7 Call in the bar | 5 | extra (xhigh) | `c467cb8` | 300,329 | 17 min 15 s |
| P8 Collecting | 6 | high | `e4ef50e` | 192,393 | 7 min 0 s |
| P10 Docs, version, test protocol | 7 | medium | `d6a99d9` | 175,897 | 5 min 40 s |

- **Sum P1 to P10:** 2,183,406 tokens (P1 to P9: 2,007,509 + P10 175,897); sub-session run time added up:
  2 h 1 min 8 s (parallelism not subtracted). P1 to P9 in detail: P1 203,656 + P4 140,772 + P3 176,732 + P2 384,124 +
  P9 136,277 + P5 254,898 + P6 218,328 + P7 300,329 + P8 192,393 = 2,007,509 tokens, run time 1 h 55 min 28 s.
- **Repeated runs:** P2 run 1 (partial, 219,719 tokens, 20 min 58 s) and P3 run 1 (161,200 tokens, 7 min 41 s) worked
  on the first base (tag `v2.0.0`) and were the starting point of the repeat after the change of base; both are already
  in the sum. P4 run 1 stayed valid after the change (cherry-pick, one small codemap conflict).
- **Wall clock (device time, UTC, 2026-12-12):** start 10:02 (branch set-up), P1 done 10:16, wave 2 (P3, P4) done 10:25,
  change of base 10:40, P2 done 11:04, wave 3 done 11:17, P6 11:29, P7 11:48, P8 11:55, P10 12:04; total from branch set-up to
  the end of P10: 2 h 2 min (including change of base, waiting, merges). Metadata were added in a follow-up commit.
- **Parallelism:** wave 2 (P2, P3, P4) and wave 3 (P5, P9) ran in parallel in separate git worktrees with partial
  branches (`wt/p2b`, `wt/p3b`, `wt/p4`, `wt/p5`, `wt/p9`); their commits were taken into the main branch by
  cherry-pick (order: see `git log`). P1, P6, P7, P8 ran directly in the main worktree.
- **Not measured:** the consumption of the parent session (planning, merges, conflict resolution, waiting) is not
  measured by the system and is not included. P7 used 300k tokens, above the plan's estimate (at most 290k).

### Deviations from the plan

Per package, from the reports of the sub-sessions (`stand.md`). A reason is given where the report or the plan gives
one; otherwise the deviation is listed as reported.

- **P1:** `dailyDate` has a fourth argument `yesterdayExists` (needed for "ask only if yesterday's session exists");
  extra helpers; `cleanBar` repairs `day` without a project to `last` (the plan says `day` needs a project); `tapConflict`
  also checks overlapping keys (option vs right option); a pattern is only valid with `YYYY`, `MM` or `DD` and at most
  80 characters.
- **P4:** `ui.bar.pinned` belongs to the Rust core (`set_bar_pinned`; `save_config` keeps the value on disk) so the
  settings dialog cannot overwrite it; `quick-call` was only logged until P7 wired it; sending still hides the bar.
- **P3:** webapp check box default is "on"; the webapp server knows no session owner, so a project with notify "on" pushes
  for all sessions in the folder of every user with a subscription; the new-session dialog stores only a deviation
  (`startMetaPatch` third argument); the server rule is rebuilt in `notifyPolicy.ts` without importing from `src/shared/`
  (see checklist). Re-applied after the change of base (four conflicts solved).
- **P2:** no `CallHost.ask`; the 30-minute question is controller state (`ctrl.asking`); "End" means end the recording and
  send, only timeout and hang up make a draft; hanging up while "understanding" keeps the text as a draft; the VAD speech
  limit rose from 60 s to 10 min; dev switch `localStorage` key `pibar-dev-latch-ms`; switching the mode during a
  recording is blocked.
- **P9:** additionally touched `chat.ts`, `chatCall.ts`, `chat.css`, `sessionsUi.ts`; the name of a day session is stored
  only as `meta.name` (like the webapp's new-session dialog); not tested in a browser.
- **P5:** `daily` only on the main project, missing `daily` means defaults; a `tab` target that is gone creates a new session
  with an info toast; an alternative that was switched off meanwhile gives an error instead of redirecting; errors show the
  main window even with `showMain` off; `nameNewSession` is exported.
- **P6:** `src/quick/index.ts` (627 lines) was split into modules; sending is blocked while the night question or the
  picker is open; waiting for the session list at most 5 s; mode `last` takes over a session created from "New · host";
  data-loss fix (`QuickSubmit.id`, event `quick-failed`, the bar restores text and attachments).
- **P7:** additional file `src/main/callSlot.ts` (one call slot and the menu bar `🎙`); `handleQuick` got options
  `raiseOnFail`, `tab`, `onTab`, `readAloud`; the first utterance resolves the target in the main window (a `new` target =
  one session; a call without speaking creates nothing); the 30-minute question with a hidden bar is only a tone, the
  question shows at the next opening; the dictation key is blocked during a call; a call over the switch time stays in the
  old session.
- **P8:** preset, model and thinking are stored with each note; "current session" is pinned to its file while collecting
  (without a file it is sent at once); ⌘Enter and attachments follow `showMain`, only the timer and "Send now" always send in
  the background; collecting switched off with leftover notes still sends them.
- **P10 (this package):** `CHANGELOG.md` is new (it did not exist in this base); the "Stand" table in
  `JOURNAL_BAR_TASKS.md` was not updated because that file is untracked and must not be changed or committed;
  `scripts/rust-manual-check.sh` and its entry in `docs/CODEMAP.md` were added.

### Known limitations and open points

- **Rust not compiled** (`lib.rs`, `quick.rs`, macOS parts); throwaway crates only for `config.rs`, `doubletap.rs`,
  `indicator.rs`. Run `scripts/rust-manual-check.sh` (permissions 755) and the manual Rust list in the test protocol.
- **Nothing checked in the running app** or in a browser; all 14 points of the manual list have an `offen – manuell` part.
- **Flaky test:** `webapp/test/desktopSync.test.ts` "only a valid API token …" (`lastUsedAt`) fails now and then, also on the
  base without any change; run it alone when red. It was green in the P10 run.
- **30-minute question with a hidden bar** only plays the tone; the question is there when the bar is opened again (P7).
- **P7 over the token estimate** (300k against at most 290k planned).
- **Webapp push:** the server knows no session owner; a project set to "on" pushes to every subscribed user with rights in
  that folder (P3). The webapp's notification check box defaults to "on".
- **Night answer per device** (localStorage): Mac and phone can answer differently.
- **Day session link is the name:** renaming a day session by hand makes the next message create a new one (ADR 0008).
- **Not yet in the bar:** a separate key shortcut for the call (plan 7: only a double tap).
- **Plan file** `JOURNAL_BAR_TASKS.md` (untracked): "Stand" table not filled; the review should use this entry.

### Checks run (P10, Linux build environment, 2026-12-12)

| Check | Result |
| --- | --- |
| `npm run check:web` (tsc, eslint, prettier, vitest, codemap, version) | green: 57 test files, 586 tests; codemap ok (1466 references, 165 source files); version ok (2.0.1) |
| `npx vite build` | green |
| `cd webapp && npm run check` | green: 206 tests (`node:test`), build ok |
| `cargo fmt --check` (`src-tauri/`) | green |
| `cargo clippy`, `cargo test` (Tauri crate) | **not run** (`gdk-3.0` missing); throwaway crates for `config.rs`, `doubletap.rs`, `indicator.rs` were green in the earlier packages and were not re-run in P10 |
| Anything in the running app | **not run** |

### Review checklist (plan section 6)

1. **Does each package meet its "done when", are deviations justified?** Partly verified. Each package ran its own
   checks and reported deviations (section above); P10 did not re-verify every "done when" one by one. The plan's own
   "Stand" table is not filled (file untracked). Result: deviations listed and reasoned where the reports gave a reason;
   per-package acceptance `offen`.
2. **New Rust fields with `#[serde(default)]`; does an old `config.json` load?** Verified by reading `config.rs`:
   `UiPrefs.bar` has `#[serde(default)]`; `BarTarget`, `CollectCfg` and `BarCfg` have `#[serde(rename_all = "camelCase",
   default)]` on the struct; `Project.daily/notify` and `SessionMeta.notify` pass through `extra`. Tests
   `old_config_without_new_fields_still_loads`, `old_config_without_bar_gets_the_defaults`,
   `partial_bar_block_fills_in_the_rest`, `journal_fields_of_projects_and_sessions_survive_a_save` exist; they ran green only
   in a throwaway crate (P1), not re-run in P10. Result: code read, tests not run in the real crate; a real old file on
   the Mac `offen – manuell`.
3. **No empty and no duplicate day sessions (placeholders considered)?** Logic covered: `src/main/barTargets.test.ts` ("the
   first message creates it once …", "two messages at the same moment still make one session", "after its tab was closed the
   placeholder opens again under its stable id …", "a host that cannot be asked gives a message instead of a possible
   second day session"), `src/shared/barResolve.test.ts`, `src/shared/quickCall.test.ts` ("only the open session is pinned at
   the start, every other target is found by the first message"; a call without speaking creates nothing). Result:
   `automatisiert` for the logic; in the app `offen – manuell` (test protocol point 2).
4. **Does nothing new appear in the bar without a setting?** Logic covered: `src/shared/barTarget.test.ts` ("anything missing
   gives today's behaviour"), `src/shared/barView.test.ts` ("slotTarget gives null for an alternative that is off"),
   `src/shared/collectRules.test.ts` ("with collecting off everything sends as before"). Read in code: `slotBtn.hidden =
   !cfg.alternative` in `src/quick/targets.ts`; `callTap` defaults to `off`. By plan, the pin button 📌 is always visible.
   Result: `automatisiert` (logic) plus code read; the bar's look `offen – manuell` (point 1).
5. **Does the main window stay in the background during a call or a collected send?** Read in code: `handleQuick` shows the
   main window only if `ui.bar.showMain` (default on, as before) and the caller does not pass `showMain: false`;
   `src/main/quickCall.ts` and `src/main/collector.ts` pass `showMain: false, raiseOnFail: false` (failures go to the bar
   instead). A normal send with a failure still shows the main window (P5 deviation). No test covers the window.
   Result: code read; `offen – manuell`.
6. **No data loss (draft on hang-up or timeout, collection after restart or failure)?** `automatisiert`:
   `src/shared/callControl.test.ts` (hang up while recording or while understood gives a draft; "no answer within 5 minutes:
   it stops, the text is a draft, nothing is sent"; "a failing segment: the text before it is kept as a draft"),
   `src/shared/collector.test.ts` ("works across a restart: old entries are due at once"),
   `src/shared/collectRules.test.ts` ("a failed group is tried again after a minute", "after a restart, whatever is due goes
   out"). The restore of text and attachments after `quick-failed` (`restore` in `src/quick/submit.ts`) has no test. Result:
   `automatisiert` for drafts and collection, `offen` for the bar restore and real restarts.
7. **i18n complete (test), codemap complete (check), files under about 400 lines, header comments?**
   - i18n: `src/shared/i18n.test.ts` is green (placeholders of every German text, static HTML keys); it does **not** check that
     each `t("…")` in the code has a German entry. A one-off scan by P10 (not committed) of all changed TypeScript files
     (`git diff 89c3cf2..HEAD`) found no `t("…")` literal without a German entry. Rust `tr(en, de)` was not checked in a
     compiled crate.
   - Codemap: `npm run check:codemap` green (1466 references, 165 source files); the new script
     `scripts/rust-manual-check.sh` is listed in `docs/CODEMAP.md`.
   - File size (`wc -l`): all **new** files are under 400 lines (largest: `src/quick/targets.ts` 392, `src/shared/callSegments.ts`
     321, `src/quick/call.ts` 301). **Touched files above about 400 lines** (already above before, line counts now; base in
     brackets): `src/main/sessions.ts` 1782 (1757), `src/shared/i18n.ts` 1644 (1511, dictionary), `src-tauri/src/config.rs`
     1060 (924), `webapp/client/src/views/sessions.css` 1034 (1024), `src/main/settings.ts` 973 (958),
     `webapp/client/src/views/chat.css` 965 (956), `src-tauri/src/lib.rs` 941 (907), `src/shared/api.ts` 897 (827),
     `src/main/sessionGroups.ts` 592 (584), `webapp/client/src/views/chat.ts` 553 (548), `src/quick/quick.css` 475 (325),
     `src-tauri/src/doubletap.rs` 456 (307), `webapp/src/server/push.ts` 405 (396), `src/shared/call.ts` 402 (428, got
     smaller). `src/quick/index.ts` was split (627 lines before, under 400 now).
   - Header comments: every new `.ts` and `.rs` file starts with a comment (checked with `head -1`).
   Result: i18n `automatisiert` (placeholders, HTML), literals checked once by hand-run script; codemap `automatisiert`;
   size rule not met by the files listed above (they were large before).
8. **Webapp server without imports from `src/shared/`, tests for push rules?** `grep` over `webapp/src/server/` finds no
   `import`/`export … from` that points to `shared` or `src/` (only comments mention `src/shared/`). Push rules:
   `webapp/test/notifyPolicy.test.ts` and `webapp/test/push.test.ts` ("notify per session and project: on pushes without a
   watch, off never, empty as before, a subproject inherits"). Result: `automatisiert` (webapp check green, 206 tests).
