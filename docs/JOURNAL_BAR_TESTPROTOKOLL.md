# Journal bar – test protocol (version 2.0.1)

This protocol lists the 14 manual test points of the journal bar plan (`JOURNAL_BAR_TASKS.md`, section 5 – local
plan file, not in the repository) for version 2.0.1 on the branch `feat/journal-bar`. For every point it names the
automated proof that exists today (test file / Rust tests) and the status of the manual check. No result is recorded
here that was not actually checked; points that need a human in the running app stay **offen – manuell** until that
happens. Recorded manual checks are only claimed when the plan's "Stand" section documents them.

Status values: `covered` – automated proof exists (plus a recorded manual check where noted); `offen – manuell` –
needs a human check in the running app (the automated part of the point is named in the table).

| Nr | Check (Prüfung) | Automated coverage (Test/Datei) | Manually checked (Manuell geprüft) | Result (Ergebnis) |
| --- | --- | --- | --- | --- |
| 1 | Without new settings the bar behaves like 2.0.0 (mode `last`, no switch, no collecting) | `src/shared/barTarget.test.ts` ("missing settings give the defaults"), `src-tauri/src/config.rs` tests (`old_config_without_bar_loads_and_bar_fields_survive_a_save`, `partial_bar_config_loads`) | offen | offen – manuell (defaults automated) |
| 2 | Mode `day`: the first message of the day creates `YYYY-MM-DD_Journal` in the project, the second lands in the same | `src/main/barTargets.test.ts` ("creates the day session … on the first send", "reuses the newest session file with the day name", placeholder reuse), `src/shared/daily.test.ts` (name pattern) | ja – P5, Dev-Konsole (`quick-submit` with `kind:"bar"`, documented in the plan's "Stand") | covered (automated + manual check in P5) |
| 3 | 00:30 with "ask": the question appears once; "keep" → yesterday's session; at 06:00 → new | `src/shared/daily.test.ts` (night rule, boundary 05:59/06:00, answers), `src/shared/barPick.test.ts` ("asks only when yesterday's day session exists", "after the switch time there is no question at all") | offen | offen – manuell (logic automated) |
| 4 | Alternative on: ⇄ visible, switches target; after the switch time back to standard. Alternative off: no button | `src/shared/barPick.test.ts` ("the alternative stays until the next switch time and is then the standard"), `src/shared/barTarget.test.ts` (settings cleaning) | offen (listed as pending in P6 "Stand") | offen – manuell (logic automated) |
| 5 | `pick`: sending locked until picked. `new`: every message a new session | `src/shared/barPick.test.ts` (mode labels and the pick hint) | offen (listed as pending in P6 "Stand") | offen – manuell |
| 6 | 📌: stays open when focus is lost; Esc hides it | none directly – only the close rules while a call/recording runs (`src/shared/barCall.test.ts`) | offen | offen – manuell |
| 7 | 2× right ⌥: bar + call; again: hang up. 2× right ⌘: bar only. Conflict rejected in the settings | `src-tauri/src/doubletap.rs` (`double_right_option_only_calls`, `double_right_command_only_opens_the_bar`, `mixed_keys_do_not_complete_a_tap`), `src/shared/barTarget.test.ts` (conflict rules) | offen | offen – manuell (detection + conflict rules automated) |
| 8 | Call: ⏸/▶ in every phase (table 2.4); 🔒 latch, unlatch → send; hang up during recording → draft | `src/shared/call.test.ts` (phases, latch, hang-up draft), `src/shared/callSegments.test.ts` ("holds what the phase does (table 2.4)") | offen | offen – manuell (phase logic automated) |
| 9 | Recording visible (dot + running time), 🎙 in the menu bar; bar hidden → call keeps running | `src/shared/barCall.test.ts` (target held until hang-up, bar does not close while a call runs) | offen (listed as pending in P7 "Stand") | offen – manuell |
| 10 | 30-minute question (shortenable to 1 min via the dev switch); without an answer → draft, nothing sent | `src/shared/call.test.ts` ("asks after 30 minutes and the recording goes on", "no answer in 5 minutes: … lies as a draft"), `src/shared/callSegments.test.ts` (clock, pause holds the clock) | offen | offen – manuell (question flow automated) |
| 11 | Collecting: Enter collects, ⌘Enter sends at once, dictation collects, countdown visible, restart loses nothing | `src/shared/collector.test.ts` (entries, grouping per target, due time after the last entry, composition) | offen (listed as pending in P8 "Stand") | offen – manuell (store logic automated) |
| 12 | Notification: session "off" → no message/sound/push; "on" → push even without having opened it before on the phone; project default inherited; the new dialog stores only deviations | `webapp/test/notifyRule.test.ts` (inheritance, session meta wins), `webapp/test/push.test.ts` (spec 2.7 on/off, project default), `src/shared/sessionStartMeta.test.ts`, `src/shared/barTarget.test.ts` (notify value) | offen (phone push) | offen – manuell (rules automated) |
| 13 | Webapp: the journal button opens/creates the day session, 📞 starts the call (or shows the start button) | `webapp/test/journalPlan.test.ts` (journal projects, night answer) | offen (listed as pending in P9 "Stand": browser) | offen – manuell (plan logic automated) |
| 14 | Main-window call and bar call exclude each other | `src/shared/barCall.test.ts` ("starts a call while none runs and hangs up a running one", target resolved once at start) | offen | offen – manuell (decision logic automated) |

Tally: 1 of 14 points covered (Nr. 2: automated + recorded manual check in P5), 13 of 14 **offen – manuell** – each
with the automated part of its logic named above.

## How this is re-checked (So wird nachgeprüft)

```bash
npm run check                    # from the repo root: types, lint, format, vitest (src/shared), vite build,
                                 # cargo fmt/clippy/test, codemap check, version check
cd webapp && npm run check       # webapp: typecheck, node tests (webapp/test), build
npm test                         # vitest run (src/shared) on its own
cargo test --manifest-path src-tauri/Cargo.toml   # Rust unit tests (doubletap.rs, config.rs, …)
```

- `npm run check:version` must report **2.0.1**; `npm run check:codemap` must be ok.
- The branch `feat/journal-bar` is **not merged** – all commands above run on that branch; `main` does not contain
  these changes yet.
- A point marked `offen – manuell` is checked by a human in the running app (desktop and/or webapp); its row stays
  open until that check is done and its result is written here – not before.