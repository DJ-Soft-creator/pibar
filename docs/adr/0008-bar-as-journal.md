# 0008 – The quick bar as a journal: targets resolved in the main window, day sessions by name, journal settings on the project

Status: accepted
Date: 2026-12-12

## Context

Since 2.0.1 the quick bar is a journal of its own (see the `### Journal` section in the READMEs): text, dictation or
a call during the day land in one **day session** per project and per journal day (e.g. `2026-12-11_Journal`). Three
structural questions came with it: where the bar's target is resolved into a session, how desktop and webapp find the
same day session without talking to each other, and where the journal settings (name pattern, switch time, night
rule) live. The bar must stay light: it opens over everything within a double tap and should not grow state of its
own.

## Decision

- **The target is resolved in the main window** (`src/main/quickBridge.ts`, planning in `src/main/barTargets.ts`).
  The bar only says "standard or alternative" plus the journal day; the main window finds or creates the session.
  Only the main window knows the open tabs, the placeholder sessions (`src/shared/pendingSessions.ts`) and the
  session lists – resolving in the bar would need all of that in the bar window and would create duplicates when a
  session is still a placeholder or a tab. The bar keeps showing the name, computed by a pure function
  (`src/shared/daily.ts`), and stays a pure function itself.
- **The day session is found by its name**: the newest session in the main project's folder whose Pi name or
  `SessionMeta.name` is the expected one (`findDailySession` in `src/shared/daily.ts`; open tabs and placeholders are
  checked first, so nothing is created twice). Desktop and webapp call the **same pure function**, so both land in
  the same session without any extra synchronisation – like the session files themselves (ADR 0007).
- **The journal settings live on the project** (`Project.daily`). Projects are already synchronised with the webapp
  (`Project.daily` and `notify` travel unchanged in the meta sync), so the webapp needs no journal settings of its
  own: the journal button and the night rule just read `Project.daily`.

## Alternatives considered

- **Resolve the target in the bar.** The bar window would have to load the session lists and know about tabs and
  placeholders; it opens more slowly, and two windows resolving at once could create two sessions. Rejected.
- **Mark the day session with an id or a side file** instead of its name. That needs extra state per session and a
  sync channel between desktop and webapp to agree on which session it is; the name already is that agreement, it is
  human readable and it survives a rename of the project. Rejected.
- **Journal settings in the bar's own config (`ui.bar`)** or per device. They would not reach the webapp, the
  webapp would need a duplicate of every rule, and two settings could disagree about what "today" means. Rejected.

## Consequences

- The bar can show a name that does not match a session renamed elsewhere until it reopens – it only plans, the
  main window has the last word.
- Find-or-create runs behind one key in the main window (`ensureDailySession`), so two sends at the same time use
  one session; the call freezes its target at the start and keeps it until hang up.
- `Project.daily` belongs to main projects only and is not inherited by subprojects (the day sessions live in the
  main project's folder); Rust keeps it for older configs via `extra` in `src-tauri/src/config.rs`.
- A project without `daily` shows no journal button in the webapp – the settings decide what appears.