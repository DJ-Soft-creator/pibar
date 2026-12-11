# 0008 – Bar as journal: day sessions resolved in the main window

Status: accepted
Date: 2026-12-12

## Context

The quick bar should work as a journal: what you send from the bar (or from the webapp's journal buttons) collects in
one session per project per day, without picking a session every time. Three questions had to be settled before the
implementation: where the session of a bar input is resolved, how the day session is found again after restarts and
across devices, and where the journal settings live.

## Decision

- **The target is resolved in the main window**, not in the bar. The main window knows the open tabs, the placeholder
  sessions and the session lists; the bar only sends its standard or alternative target plus the journal day and
  shows the resolved name as a pure function. The planning lives in `src/main/barTargets.ts`, the wiring in
  `src/main/quickBridge.ts`; calls and collected sends never bring the main window forward.
- **The day session is found by name**: the newest session in the (main) project's folder whose Pi name or PiBar name
  (`SessionMeta.name`) equals the expected name. Open tabs and placeholders (`src/shared/pendingSessions.ts`) are
  checked first, otherwise duplicates appear. The session is created at the first send of the day, never when the bar
  only opens. Desktop and webapp use the same pure function (`src/shared/daily.ts`), so no extra synchronisation is
  needed.
- **The journal settings sit on the project** (`Project.daily`: switch, name pattern, switch time, night rule). They
  sync with the webapp through the existing project metadata, and the webapp needs no settings of its own. Bar
  settings stay desktop-only (`ui.bar`).

## Consequences

- The bar stays thin: it shows the target name, the ⇄ switch and the night question; session handling lives in the
  main window. A target without a known project fails with a toast, not a crash.
- `daily` is edited for main projects only and is not inherited by subprojects – day sessions live in the main
  project's folder; a subproject's bar target resolves in its main project's folder.
- The webapp shows its journal buttons (📓/📞) from the same data: they appear while at least one project has
  `daily`, and the night answer is kept per device.