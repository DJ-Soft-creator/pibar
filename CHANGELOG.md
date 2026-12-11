# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [2.0.1] – 2026-12-12

**What this version contains.** The quick bar becomes a journal: what you send from the bar collects in one day
session per project (`YYYY-MM-DD_Journal`), with a night rule across midnight and a standard/alternative target; the
phone call gains pause/play, latch and segments and can be started from the bar with a double tap; notes can be
collected in the bar and sent grouped per target; notifications can be switched per session or project; and the
webapp gets journal buttons. The version also carries the features that were already on the branch before the
journal plan: the call mode in the main window and webapp, project folders, manual arrangement in the webapp, model
speed statistics and the webapp's new-session sheet.

**Review hint.** Everything in this entry is on the branch `feat/journal-bar` (**not merged** into `main`). Journal
plan packages and their commits: P1 `6de81ed`, P2 `4e9fd51`, P3 `eed8570`, P4 `5570fba`, P5 `2dabca6`, P6 `395bb3c`,
P7 `dbdbeca`, P8 `199960f`, P9 `51ef757`, P10 = this entry (commit `docs: version 2.0.1, journal bar docs, test
protocol and review-ready changelog`). Before the plan, on the same branch: `90618a4` and `bce6cdd` (call mode,
project folders, manual arrangement, model speed, new-session sheet) and `89c3cf2` (call level via audio worklet).
To verify, on that branch: `npm run check` and `cd webapp && npm run check` must be green (they include
`check:version` = 2.0.1, `check:codemap`, `npm test`, `cargo test` and the webapp tests). The point-by-point
evidence is [`docs/JOURNAL_BAR_TESTPROTOKOLL.md`](docs/JOURNAL_BAR_TESTPROTOKOLL.md); spec references ("Spec 2.3")
point to section 2 of the plan file `JOURNAL_BAR_TASKS.md` (local, gitignored).

### Added

*Journal bar (plan P1–P9) — each point: spec · shell · central files · package + commit · check status:*

- **Day sessions (journal)** — Spec 2.1, 2.2 · Desktop + webapp · `src/shared/daily.ts`, `src/main/barTargets.ts`,
  `src/main/projectDaily.ts`, `src/main/quickBridge.ts` · P1 `6de81ed`, P5 `2dabca6` · `automatisiert`
  (`src/shared/daily.test.ts`, `src/main/barTargets.test.ts`) + recorded manual check in P5 (dev console) —
  protocol Nr. 2 covered
- **Standard and alternative target, night question** — Spec 2.3, 2.2 · Desktop · `src/shared/barTarget.ts`,
  `src/shared/barPick.ts`, `src/main/barTargets.ts`, `src/quick/targets.ts` · P1 `6de81ed`, P5 `2dabca6`,
  P6 `395bb3c` · `automatisiert` (`barTarget.test.ts`, `barPick.test.ts`); live `offen – manuell` — protocol Nr. 3–5
- **Call controls: pause/play in every phase, latch, segments, 30-minute question** — Spec 2.4 · Desktop + webapp ·
  `src/shared/call.ts`, `callSegments.ts`, `callVad.ts`, `callAudio.ts`, `callBar.ts`, webapp `readAloud.ts` ·
  P2 `4e9fd51` · `automatisiert` (`call.test.ts`, `callSegments.test.ts`, `callVad.test.ts`); live
  `offen – manuell` — protocol Nr. 8, 10
- **Phone control in the bar (call per double tap)** — Spec 2.4, 2.5 · Desktop · `src/shared/barCall.ts`,
  `src/quick/call.ts`, `src/main/quickCall.ts`, `src-tauri/src/doubletap.rs` · P4 `5570fba` (binding), P7 `dbdbeca`
  (call in the bar) · `automatisiert` (`barCall.test.ts`, Rust tests in `doubletap.rs`); live `offen – manuell` —
  protocol Nr. 7, 9, 14
- **Pin (📌)** — Spec 2.5 · Desktop · `quick.html`, `src/quick/index.ts`, `src/quick/dom.ts`, `src/main/settings.ts`
  · P4 `5570fba` · `offen – manuell` — protocol Nr. 6
- **Collecting store** — Spec 2.6 · Desktop · `src/shared/collector.ts`, `src/main/collector.ts`,
  `src/quick/collect.ts` · P1 `6de81ed`, P8 `199960f` · `automatisiert` (`collector.test.ts`); live
  `offen – manuell` — protocol Nr. 11
- **Notification per session or project** — Spec 2.7 · Desktop + webapp · `src/shared/barTarget.ts` (notify value),
  `src/main/sessionStartMeta.ts`, webapp `src/server/notifyRule.ts`, `src/server/push.ts` · P3 `eed8570` ·
  `automatisiert` (`webapp/test/notifyRule.test.ts`, `push.test.ts`, `src/shared/sessionStartMeta.test.ts`); phone
  push `offen – manuell` — protocol Nr. 12
- **Webapp journal buttons** — Spec 2.8 · webapp · `webapp/client/src/views/journal.ts`, `journalPlan.ts`,
  `sessionsProjectDaily.ts`, `sessions.ts` · P9 `51ef757` · `automatisiert` (`webapp/test/journalPlan.test.ts`);
  browser `offen – manuell` — protocol Nr. 13

*Already on the branch before the journal plan (kept from the earlier [2.0.1] draft; no spec number — they predate
the plan):*

- **Call mode** (desktop and webapp): the phone button next to the microphone starts a spoken conversation with
  the open session — it listens, sends what you said, reads the answer aloud and listens again. Automatic mode
  (a pause sends) or push-to-talk (hold the button or Space); the answer can be interrupted by speaking
  (barge-in). Settings under Voice & Audio. Recordings are converted to 16 kHz mono WAV before transcription;
  the microphone level is measured in an audio worklet, so the call keeps hearing while the window is in the
  background (macOS: App Nap disabled for the app). · Commits `90618a4`, `bce6cdd`, `89c3cf2` · `automatisiert`
  (`src/shared/call.test.ts`, webapp voice tests); live `offen – manuell`
- **Project folders** (desktop and webapp): a named, collapsible container that files main projects together.
  Folders are moved by their grip like projects and sync through the projects' `folder` field; open/closed is
  kept per device (desktop) or as a list setting (webapp). · Commit `90618a4` · `automatisiert`
  (`src/shared/projects.test.ts`: folder sorting, moves, filing)
- **Manual arrangement in the webapp session list**: sessions ("Own order"), projects, subprojects and project
  folders can be dragged by a grip (touch and mouse) or stepped up/down in their sheet; the order logic is
  shared with the desktop and syncs through the projects' `order` field. · Commits `90618a4`, `bce6cdd` ·
  `automatisiert` (`src/shared/sessionOrder.test.ts`, `src/shared/projects.test.ts`)
- **Model speed statistics**: generation and prefill speed (tokens per second) measured live per model call;
  shown in the desktop's usage statistics and the webapp's chat sheets. · Commit `bce6cdd` · `automatisiert`
  (`src/shared/speed.test.ts`)
- **New-session sheet (webapp)**: the picked preset can be remembered as the project's default; group and colour
  can be chosen right away, like the desktop's dialog. · Commit `bce6cdd` · `offen – manuell` (no dedicated test
  file)

### Changed

- README (EN/DE) documents the call mode and the extended voice settings — and, in P10, the journal features of
  this version (day sessions, standard/alternative target, pin, collecting, call in the bar, notification per
  session/project, webapp journal buttons). Version bumped to 2.0.1 in all version places.
- New docs: ADR [0008](docs/adr/0008-bar-as-journal.md) (bar as journal) and the test protocol
  [`docs/JOURNAL_BAR_TESTPROTOKOLL.md`](docs/JOURNAL_BAR_TESTPROTOKOLL.md).

### Fixed

- None.

### Tests

- Tests: call mode, project ordering, model speed, WAV encoding (desktop); webapp voice tests extended.
  (Commits `90618a4`, `bce6cdd`)
- Journal bar: `src/shared/daily.test.ts`, `barTarget.test.ts`, `barPick.test.ts`, `barCall.test.ts`,
  `collector.test.ts` (shared logic), `src/main/barTargets.test.ts` (target resolution),
  `webapp/test/journalPlan.test.ts`, `webapp/test/notifyRule.test.ts`, extended `webapp/test/push.test.ts`; Rust
  tests in `doubletap.rs` and `config.rs`. All automated, green inside `npm run check` and
  `cd webapp && npm run check`.

### Review checklist (external control)

Section 6 of the plan, one result/evidence per point (file/test/commit). No result is claimed that was not checked:

1. **Does every package meet its "Fertig wenn", are deviations justified in "Stand"?** — Yes per the local plan
   file `JOURNAL_BAR_TASKS.md` § "Stand": P1–P9 each "Fertig, beide Checks grün", deviations listed per package;
   commits `6de81ed`…`199960f`. (The plan file is local/gitignored — read its "Stand" table there.)
2. **New Rust `UiPrefs` fields with `#[serde(default)]`? Old `config.json` loads?** — Yes: the new `ui.bar` fields
   in `src-tauri/src/config.rs` (`BarCfg`, `BarTargetCfg`, `CollectCfg` with serde defaults); tests
   `old_config_without_bar_loads_and_bar_fields_survive_a_save` and `partial_bar_config_loads` (green inside
   `npm run check`).
3. **No empty day sessions, no duplicates (placeholders respected)?** — Creation only at the first send
   (`src/main/barTargets.test.ts` "creates the day session … on the first send"), finding checks open tabs and
   placeholders first (`src/shared/daily.test.ts` "sessions without a file … come first"); recorded manual check
   in P5 (dev console, "Stand").
4. **Nothing new in the bar without a setting (lean)?** — Defaults keep mode `last`, no alternative, collecting off
   (`src/shared/barTarget.test.ts` "missing settings give the defaults"); live check `offen – manuell`
   (protocol Nr. 1).
5. **Main window stays in the background for calls/collected sends?** — By design: bar call and collector send
   through the target resolution without showing the main window (`src/main/quickCall.ts`, `src/main/collector.ts`;
   basic decision "Hauptfenster aufpoppen?" in the plan); live check `offen – manuell` (protocol Nr. 9, 11).
6. **No data loss: draft on hang up/timeout, collecting store after restart/failure?** — Hang up during recording
   and the 5-minute timeout end as a draft (`src/shared/call.test.ts`); the collecting store lives in localStorage
   and a failure keeps the entries for a retry (`src/main/collector.ts`, `collector.test.ts`); live check
   `offen – manuell` (protocol Nr. 8, 10, 11).
7. **i18n complete (test), codemap complete (check), files < ~400 lines, header comments?** — `npm run check`
   green: i18n key test (`src/shared/i18n.test.ts`), `check:codemap`, prettier/rustfmt; files kept near the
   ~400-line rule, splits documented in the plan's "Stand" (e.g. P2: `call.ts` held at 404 lines, logic moved to
   `callSegments.ts`/`callVad.ts`/`callAudio.ts`).
8. **Webapp server: no imports from `src/shared/`, tests for push rules?** — `webapp/src/server/notifyRule.ts`
   imports nothing from `src/shared` (its header comment states the rule); tests `webapp/test/notifyRule.test.ts`
   and the extended `webapp/test/push.test.ts` (green inside `cd webapp && npm run check`).

## [2.0.0] – 2026-12-07

- Browser/PDF picker for chat links, persistent new sessions, exit guard and start meta.
