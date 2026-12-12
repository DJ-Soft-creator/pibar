# 0008 – The quick bar as a journal: targets resolved in the main window, day session by name, settings at the project

Status: accepted
Date: 2026-12-12

## Context

The quick bar (the small window that opens over everything) was a way to drop a message into "the current session".
For a journal it has to do more: during the day everything goes into **one session per day** (e.g.
`2026-12-11_Journal`), as text, dictation or phone call, without the main window getting in the way. The bar window
cannot do this alone: the open session tabs, the Pi processes, the session list of the hosts and the session
metadata live in the main window (`src/main/`), and the bar is a second webview that only knows what it is sent.
The webapp (ADR 0007) needs the same day session on the phone, so the rule for "which session is today's" must not
live in the bar only. Also, nothing may change for existing users: without settings the bar behaves as in 2.0.0.

## Decision

- **The target is resolved in the main window, not in the bar.** The bar only says what it wants: a `QuickTarget`
  of kind `bar` (slot `standard` or `alternative`, journal date and night answer if known) or `tab` (a session that has
  no file yet). The main window plans it with the pure function `planBarTarget` (`src/shared/barResolve.ts`) and
  carries it out with `resolveBarTarget` (`src/main/barTargets.ts`): open tab, then placeholder of a session without
  a file, then the host's session list, and only then creates the session. Resolution runs one after the other, so two
  messages in the same moment make one session. After sending, the main window tells the bar where the message went
  (`quick-sent`), which is how the mode "last" learns its session. A call only resolves its target with the first
  utterance, so a call without a word creates nothing.
- **The day session is found by its name, not by a stored id.** `dailyName(pattern, date)` gives `2026-12-11_Journal`;
  `findDailySession` looks for that name (Pi name or PiBar name) in the folder of the main project, newest wins.
  Desktop and webapp use the same pure functions (`src/shared/daily.ts`), so a day session made on the phone is found
  on the Mac and the other way round, without any sync of a "today" pointer. The night rule (`ask` / `keep` / `new`
  between 00:00 and the switch time) is a pure function of the clock, the settings and a stored answer per night.
  The question is asked only if yesterday's session exists.
- **Journal settings belong to the project, bar settings to the bar.** `Project.daily` (name pattern, switch time,
  night rule) is set in the project dialog and is **not** inherited by subprojects (a subproject uses the main
  project's `daily` and folder); `Project.notify` is inherited like the preset. The bar's own choices (standard and
  alternative target, collecting, show main window, pinned, call shortcut) are `ui.bar` in the config. Choosing the
  mode `day` for a project without `daily` creates `daily` with the defaults, so the webapp shows its journal button.
  Everything is optional with defaults that mean "as in 2.0.0"; in Rust every new field has `#[serde(default)]`, and
  `Project`/`SessionMeta` keep the new fields through `extra`.
- **Pure logic in `src/shared/`, wiring in `src/main/` and `src/quick/`.** Day, target, collecting and call rules are
  pure functions with tests. The webapp server (`webapp/src/server/`) does not import from `src/shared/`; the one rule
  it needs (notification policy) is rebuilt in `notifyPolicy.ts` and tested there.
- **One call at a time, one shared control.** The phone control (pause/play, locking, segments, hang up) is the shared
  `CallController`; the bar and the main window each use it, and `callSlot.ts` lets only one of them hold a call.

## Consequences

- A send from the bar needs the main window to be running (it always is while PiBar runs); if it cannot carry the send
  out, it says so (`quick-failed`) and the bar puts text and attachments back.
- Renaming a day session by hand makes the next message of that day create a new one: the name is the link. This is
  accepted because it keeps desktop, webapp and the host files free of extra state.
- Changing the name pattern of a project changes which session counts as "today"; older day sessions stay as they are.
- The night answer is stored per device (localStorage), so Mac and phone may answer differently; both then find the
  same session once they agree on the date.
- A new bar target kind needs a case in `planBarTarget` and in `QuickTarget` (`src/shared/api.ts`).
- The Rust parts (config, double tap, quick window, menu bar indicator) were written without compiling the Tauri
  crate; `scripts/rust-manual-check.sh` checks them on the Mac.
