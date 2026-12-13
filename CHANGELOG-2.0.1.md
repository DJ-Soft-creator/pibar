# Changelog 2.0.1 — “the quick bar as a journal” (review document)

This file is the changelog of version **2.0.1** and, at the same time, the **review document** for an external check.
It is written so that a reviewer can judge this version **on its own**, without the other branches and without any
file that is not in the repository. Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), the
version follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

Why a separate file and no entry in a shared `CHANGELOG.md`: this base commit (`89c3cf2`) has no `CHANGELOG.md` at
all, and several branches carry their own 2.0.1 entry. A file with the version in its name can be handed to a reviewer
by itself — `git show <head of this branch>:CHANGELOG-2.0.1.md` is enough, no checkout of another branch required.

---

## 1. At a glance

| | |
|---|---|
| **Branch** | `feat/journal-bar-Qwen-imporved` (not merged into `main`) |
| **Base** | `89c3cf2` = version 2.0.0 **plus** the call mode (`90618a4`, `bce6cdd`, `89c3cf2`) that the plan assumes as existing |
| **Head** | `21bc2e0` (2026-12-13) |
| **Commits** | 18 (`git rev-list --count 89c3cf2..HEAD`): 15 feature/documentation commits, 3 merge commits of the parallel waves and this changelog |
| **Size** | `git diff --shortstat 89c3cf2..HEAD` → 131 files, +14774 / −1317 (89 desktop TypeScript, 9 Rust, 22 webapp, 4 docs, 7 at the root: version files, both READMEs, `quick.html`, `.prettierignore`, this file) |
| **Version** | 2.0.1 in `package.json`, `package-lock.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `README.md`, `README.de.md` (`npm run check:version`) |
| **Tests** | root Vitest **307 → 619** (45 → 71 files), webapp **196 → 216**, Rust **131** passing |
| **Checks** | `npm run check` green, `cd webapp && npm run check` green (see section 3 for how often and in which environment) |

**Relation to the other 2.0.1 branches.** The branches `feat/journal-bar` and `feat/journal-bar-2.0.1-Claude_Sonnet`
sit on the **same base commit** `89c3cf2`, so the three implementations are comparable. This branch contains
**nothing** from them: no commit was cherry-picked, no file was copied, no diff was applied. Everything below was
written from the plan on this branch only. A reviewer who wants to compare can do so with
`git diff 89c3cf2..feat/journal-bar` / `git diff 89c3cf2..feat/journal-bar-2.0.1-Claude_Sonnet`, but that is not
needed to review this version.

---

## 2. How to review this branch on its own

```bash
git checkout feat/journal-bar-Qwen-imporved
git log --graph --oneline 89c3cf2..HEAD          # 18 commits; --graph shows the three wave merges
git show --stat <hash>                           # per package: files and size
npm run check                                    # tsc, eslint, prettier, vitest, codemap, version, vite build, cargo
cd webapp && npm run check                       # typecheck, node:test suite, build
```

* **Spec references** (“spec 2.3” …) point to section 2 of the implementation plan `JOURNAL_BAR_TASKS.md`. That file
  is **gitignored by design** and therefore *not* part of any branch. Every point in section 5 below therefore quotes
  what the spec demands, so that the review does not depend on the plan file.
* **Cargo on this machine** needs `DEVELOPER_DIR=/Library/Developer/CommandLineTools`; without it every `cc` link
  step fails with “You have not agreed to the Xcode license agreements” (exit 69). That is an environment property,
  reproducible on the untouched base — not something this branch introduced.
* **Point-by-point evidence** of the manual test list lives in [`docs/JOURNAL_BAR_TESTPROTOKOLL.md`](docs/JOURNAL_BAR_TESTPROTOKOLL.md)
  (14 points, English), the architecture decision in [`docs/adr/0008-bar-as-journal.md`](docs/adr/0008-bar-as-journal.md).

---

## 3. Verification status — read this first

**What was verified (automated, reproducible):**

| Check | Result |
|---|---|
| `npm run check` (root) | green — tsc strict, ESLint, Prettier, **619 Vitest tests / 71 files**, `check:codemap` (1534 references / 172 source files), `check:version` (2.0.1), `vite build`, `cargo fmt --check`, `cargo clippy -D warnings`, `cargo test` (**131 passed**) |
| `cd webapp && npm run check` | green — typecheck (server + client), **216 tests**, build. Verified with **three consecutive full runs** (216/216 each) after the harness fix in `182384f` |

**What was not verified:** nothing was checked in a **running** program. No desktop app, no browser, no microphone,
no menu bar, no real web push to a phone. Everything marked `open – manual check needed` in the test protocol still
needs a person. Items 7 (real CGEventTap), 9 (menu bar indicator) and 12 (real push on a phone) additionally cannot be
automated at all.

**Two environment findings, both verified against the untouched base:**

1. *Xcode license / `DEVELOPER_DIR`* — see section 2. On the base the same error appears.
2. *Flaky webapp test* — `webapp/test/sessionLock.test.ts` (“server: pi_open / pi_attach give the lock error; force:
   true takes over”) failed sporadically with `ENOTEMPTY` while the fake-host temp directory was removed. Measured on
   the **untouched base `89c3cf2`**: same failure, 194 pass / 1 fail, green in isolation → pre-existing. Fixed in the
   **test harness only** (`182384f`, `webapp/test/fakeHost.ts`, `rmSync` with `maxRetries`) — no product code.

---

## 4. What 2.0.1 does

The quick bar becomes a journal of its own. During the day everything lands in **one session per project and per
journal day** (e.g. `2026-12-11_Journal`) — as text, dictation or call. The bar has a standard target and optionally
an alternative one, a night rule across midnight, its own call shortcut, a pin and a collecting store. The phone
control gains pause/play in every phase, a latching push-to-talk, segments for long recordings and a draft when
hanging up. Notifications can be set per session and per project on desktop **and** webapp, and the webapp gets
journal buttons. **Without any new setting the bar behaves exactly as in 2.0.0** (only the 📌 button is new).

---

## 5. Added — per point: spec · shell · files · package + commit · check status · protocol

*Each point quotes the requirement it implements, so the review works without the plan file.*

- **Day session (journal) as target** — spec 2.1/2.2: one session per project and journal day, named after the
  pattern (`YYYY-MM-DD_Journal`), created **with the first message of the day, never on opening the bar**, found by
  name (Pi name *or* `SessionMeta.name`) in the folder of the main project, newest wins, open tabs and placeholders
  count first. · Desktop + webapp · `src/shared/daily.ts`, `src/main/barTargets.ts`, `src/main/quickBridge.ts`,
  `webapp/client/src/views/journal.ts` · **P1** `d0abfff`, **P5** `d854dee`, **P9** `0f84fc8` · automated
  (`src/shared/daily.test.ts`, `src/main/barTargets.test.ts`, `webapp/test/journalPlan.test.ts`) · protocol Nr. 2

- **Standard and alternative target, four target modes** — spec 2.3: mode `day` / `last` / `new` / `pick`, project and
  model preset per target; the alternative target adds a `⇄` switch that jumps back to the standard target at the
  switch time; a manual choice lasts until the bar closes; `pick` blocks sending. · Desktop ·
  `src/shared/barTarget.ts` (`cleanBar`), `src/shared/barPick.ts`, `src/main/barTargetSettings.ts`,
  `src/shared/barTargetEdit.ts`, `src/quick/{pick,targets,state,send}.ts` · **P1** `d0abfff`, **P5** `d854dee`,
  **P6** `59b68d7` · automated (`barTarget.test.ts`, `barPick.test.ts`, `src/quick/pick.test.ts`) · protocol Nr. 1, 4, 5

- **Night rule** — spec 2.2: from `switchAt` (default 06:00) to 23:59 the day is today; between 00:00 and `switchAt`
  the rule is `ask` (once per night, only when yesterday's day session really exists), `keep` or `new`; the answer
  lasts until the next switch time. · Desktop + webapp · `src/shared/daily.ts` (`dailyDate`, `nightKey`),
  `src/quick/pick.ts`, `webapp/client/src/views/journalPlan.ts` · **P1** `d0abfff`, **P6** `59b68d7`, **P9** `0f84fc8` ·
  automated (`daily.test.ts` incl. 05:59/06:00, midnight, month and year change; `barPick.test.ts`) · protocol Nr. 3

- **Call control: pause/play in every phase, latching PTT, segments, 30-minute question, draft on hang up** — spec
  2.4: ⏸/▶ replaces “mute” and behaves per phase (listening / recording / Pi thinking / speaking); 🔒 latches the
  recording; long recordings are cut about every 60 s at a quiet point (VAD ≥ 300 ms, at the latest 120 s) and
  transcribed in order; after 30 minutes PiBar asks and stops after 5 minutes without an answer; hanging up puts what
  was heard into the input as a **draft** (not sent). · Desktop + webapp · `src/shared/call.ts` plus the new
  `callVad.ts`, `callAudio.ts`, `callSegments.ts`, `callLatch.ts`, `callTiming.ts`, `callAsk.ts`, `callDraft.ts`,
  `callSpeech.ts`, `speechPause.ts`, `callBar.ts`, webapp `readAloud.ts` · **P2** `26997d4` · automated
  (`call.pause.test.ts`, `call.segments.test.ts`, `callLatch.test.ts`, `callAsk.test.ts`, `callTiming.test.ts`,
  `callDraft.test.ts`, `callSpeech.test.ts`, `speechPause.test.ts`, `voice.test.ts`) · protocol Nr. 8, 10

- **Call in the bar, call shortcut, pin** — spec 2.5: a second double-tap binding (default 2× ⌥ right) opens the bar
  and starts a call, pressed again it hangs up; a conflicting binding is refused in the settings; 📌 keeps the bar open
  on focus loss (Esc and the bar shortcut still hide it); while a call runs the bar never hides; only one call at a
  time app-wide; the main window is never brought to the front by a call. · Desktop ·
  `src-tauri/src/doubletap.rs` + `src-tauri/src/doubletap/bindings.rs`, `src-tauri/src/barcfg.rs`,
  `src-tauri/src/quick.rs`, `src/quick/focus.ts`, `src/quick/call.ts`, `src/quick/callUi.ts`, `src/shared/quickCall.ts`,
  `src/main/quickCall.ts` · **P4** `42a3a1f`, **P7** `20899f0` · automated (Rust tests in `doubletap/bindings.rs`,
  `barcfg.rs`; `src/shared/barTaps.test.ts`, `src/quick/focus.test.ts`, `src/quick/call.bar.test.ts`,
  `src/quick/call.bridge.test.ts`, `src/main/quickCall.test.ts`) · protocol Nr. 6, 7, 9, 14

- **Collecting store** — spec 2.6: with the setting on, Enter files the text as a note (⌘Enter sends immediately),
  dictation becomes one entry, an entry remembers time and target, everything of a target is sent as **one** message
  X minutes after the **last** entry, grouped per target, retries every minute after a failure, survives a restart,
  calls never go into it. · Desktop · `src/shared/collector.ts`, `src/main/collector.ts`, `src/quick/collect.ts` ·
  **P1** `d0abfff`, **P8** `4f8494e` · automated (`src/shared/collector.test.ts`, `src/main/collector.test.ts`,
  `src/quick/collect.test.ts`) · protocol Nr. 11

- **Notification per session and per project** — spec 2.7: effective value = `SessionMeta.notify` → project (inherited
  by subprojects) → default; `on` = desktop notification **and** web push even if the session was never open on the
  phone (but not while it is on screen), `off` = nothing, no sound, no push; the new-session dialog stores only the
  deviation from the pre-filled value. · Desktop + webapp · `src/shared/barTarget.ts` (`notifyFor`),
  `src/shared/subprojects.ts`, `src/main/{activity,sessions,projectDialog,sessionGroups}.ts`,
  `src/shared/sessionStartMeta.ts`, webapp `src/server/notifyRule.ts`, `src/server/push.ts` · **P1** `d0abfff`,
  **P3** `ec0a895` · automated (`barTarget.test.ts`, `metaSync.test.ts`, `sessionStartMeta.test.ts`,
  `webapp/test/notifyRule.test.ts`, `webapp/test/push.test.ts`) · protocol Nr. 12

- **Webapp journal button** — spec 2.8: `📓 Journal` (+ `📞`) in the head of the session list, only when at least one
  project has `daily`; choice between several journal projects, night sheet, find the day session with the **same pure
  function** as the desktop, create it like the new-session dialog, open the chat; `📞` starts the call with a
  “Start call” button when iOS blocks audio. · webapp · `webapp/client/src/views/{journal,journalPlan,sessionsProjectDaily}.ts`,
  `views/sessions.ts`, `views/chat.ts`, `views/chatCall.ts` · **P9** `0f84fc8` · automated
  (`webapp/test/journalPlan.test.ts`) · protocol Nr. 13

### Changed

- **Menu bar indicator generalised** (spec 2.4): `screen_indicator` became `indicator_set(kind, active)` in
  `src-tauri/src/lib.rs` so `🎙` (call) and `🖥 Pi` (screen) can show at the same time — **P2** `26997d4`.
- **Settings and project dialog**: new section “PiBar” in the settings (`src/main/barSettings.ts`,
  `src/main/barTargetSettings.ts`), “Day sessions (journal)” fields in the project dialog
  (`src/main/projectDialog.ts`, `src/main/projectDaily.ts`), “Notifications” per project and per session —
  **P3/P4/P5**.
- **`src/quick/index.ts` split into modules** (677 → 352 lines): `pick.ts`, `models.ts`, `attach.ts`, `targets.ts`,
  `state.ts`, `dom.ts`, `size.ts`, `send.ts`, `wire.ts` — behaviour unchanged — **P6** `59b68d7`, **P11** `11d3362`.

### Fixed

- **Pause bug in `src/shared/voice.ts`** (found while implementing spec 2.4): `speak()` resolved its promise on
  `onpause`, so pausing the reading made the call believe the phrase was finished. Pause and stop are now told apart —
  **P2** `26997d4`.
- **Duplicate i18n key** `"At night"` (created twice by two packages, TypeScript error TS1117) removed in the merge
  **P9** `fbd6949`; the whole journal vocabulary now uses **one key per concept** (`11d3362`, six dead keys removed).
- **Flaky webapp test** (test harness only, see section 3) — `182384f`.
- **Local artifact ignored by Prettier**: `.prettierignore` now ignores `Vergleich_*.html`, an untracked review file
  that broke `npm run check` — `193c589`.

### Documentation

- Version 2.0.1 everywhere, `README.md` / `README.de.md` with the same new “Journal” section in both languages
  (**P10** `9ee83a8`), ADR [`0008-bar-as-journal.md`](docs/adr/0008-bar-as-journal.md) (target resolution in the main
  window, day session by name, journal settings on the project), test protocol
  [`docs/JOURNAL_BAR_TESTPROTOKOLL.md`](docs/JOURNAL_BAR_TESTPROTOKOLL.md) (English, `21bc2e0`), `docs/CODEMAP.md`
  complete (`check:codemap` green).

---

## 6. Packages, commits and timeline

Waves ran in parallel in separate git worktrees (`wt2/p2`, `wt2/p3`, `wt2/p4`, `wt2/p9`) and were merged into this
branch; the merges are `6643cea` (P4), `ed9705d` (P2) and `fbd6949` (P9). Times are local (2026-12-13).

| Wave | Package | Commit | Time | Scope | New tests | Deviations (short, see section 8) |
|---|---|---|---|---|---|---|
| — | setup | `193c589` | 11:58 | `.prettierignore` for the local comparison artifact | – | – |
| 1 | **P1** data model + pure logic | `d0abfff` | 12:09 | 13 files, +1459/−9 | 73 Vitest + 4 Rust | `findDailySession` throws on unusable input instead of returning empty; `dailyDate` takes `hasYesterday` |
| 2 | **P4** call tap, pin, bar window | `42a3a1f` | 12:45 | 16 files, +1112/−148 | 18 Vitest + 5 Rust | new `src-tauri/src/barcfg.rs` (>400-line rule), extra command `set_bar_pinned` |
| 2 | **P3** notification | `ec0a895` | 12:51 | 15 files, +597/−59 | 24 Vitest | webapp `loadMeta` shows a toast instead of a silent catch |
| 2 | **P2** call control | `26997d4` | 13:18 | 37 files, +3205/−576 | 73 Vitest + 2 Rust | nine new shared modules; `call.ts` stays 479 lines; 30-min question for **any** recording |
| 3 | **P9** webapp journal | `0f84fc8` | 13:32 | 12 files, +557/−3 | 8 Vitest | pure webapp logic in `journalPlan.ts` (webapp tests cannot import `src/shared`) |
| 3 | **P5** targets + resolution | `d854dee` | 13:35 | 12 files, +1476/−26 | 26 Vitest | resolution in new `src/main/barTargets.ts`; `saveConfigStrict()` in `state.ts` |
| 4 | **P6** bar UI | `59b68d7` | 13:54 | 17 files, +2490/−559 | 53 Vitest | `index.ts` 677 → 306 lines; `⇄` in the footer, not the header (sketch 2.9) |
| 5 | **P7** call in the bar | `20899f0` | 14:11 | 17 files, +1830/−87 | 38 Vitest | extra bridge events (`quick-call-start/-end/-acked/-error/-stop`) |
| 6 | **P8** collector | `4f8494e` | 14:21 | 14 files, +1601/−11 | 41 Vitest | extra event `collector-request`; target travels with the entry |
| — | **P11** consolidation | `11d3362` | 14:31 | 17 files | 0 (619 kept) | size limit met, one i18n key per concept, big test files split |
| 7 | **P10** version + docs | `9ee83a8` | 14:35 | 11 files, +160/−9 | – | changelog kept out of this commit (separate file) |
| — | harness fix | `182384f` | 14:56 | `webapp/test/fakeHost.ts` | – | pre-existing flake, test-only |
| — | docs language | `21bc2e0` | 14:58 | test protocol → English | – | `CONTRIBUTING.md` requires English docs |
| — | changelog | (this commit) | 15:05 | `CHANGELOG-2.0.1.md`, this review document | – | separate file instead of a shared `CHANGELOG.md` (section 0) |

---

## 7. How the execution rules are met (state, concurrency, shared state, async tests)

Every package was required to check its own diff against these rules and to report a table. Consolidated:

| Package | State 2a (validate → commit → cleanup) | Concurrency 2b (lock + no swallowed errors) | Shared state 2c (single source of truth) | Async tests 3 (concurrency / rollback / propagation) |
|---|---|---|---|---|
| P1 `d0abfff` | ✅ `clean*` repairs instead of discarding, unknown fields survive (`extra` in Rust) | ✅ no empty fallbacks; `findDailySession` reports `ambiguous` + `all` instead of a silent empty result | ✅ all new logic in `src/shared/`, Rust config is the only store | n/a (pure functions) — stated explicitly in the report |
| P2 `26997d4` | ✅ draft is handed over **before** the call is torn down; a failing draft keeps the call alive | ✅ one microphone, latches/segments/hangups serialised; transcription errors reach the UI | ✅ call state lives in `src/shared/call*.ts`, no second frontend state | ✅ e.g. two `hangUp()` in parallel, pause during unlatch, mic refusal rejects `start()` |
| P3 `ec0a895` | ✅ settings written only after validation; only minimal overrides stored | ✅ no silent catch in the notify path; broken meta store rejects `settled()` | ✅ one rule per side: `notifyFor` (desktop), `notifyRule.ts` (server, no `src/shared` import) | ✅ two concurrent `settled()`, failing sender leaves subscriptions/meta intact |
| P4 `42a3a1f` | ✅ a refused binding writes nothing, detector is not armed | ✅ `bar_edit` lock + 8-thread test, two bindings with their own detector | ✅ `ui.bar` in Rust config, changed only through dedicated commands | ✅ two setting changes run one after the other, failed write reaches the caller |
| P5 `d854dee` | ✅ `daily` is only added, a failed save rolls the project back | ✅ **`runExclusive` per host/folder/name: two parallel sends create exactly one day session** | ✅ resolution in the main window, the bar stays a pure function | ✅ concurrent resolution → one session; failing `listSessions` rejects, no substitute session |
| P6 `59b68d7` | ✅ target switch keeps text, attachment, preset | ✅ generation counter per open; `quick-sent` during sending is deduplicated | ✅ settings in Rust config, bar keeps only volatile choice | ✅ triple send → one message; failing settings write leaves state intact |
| P7 `20899f0` | ✅ draft first, teardown second; a rejected draft keeps the call alive | ✅ button + `quick-call` at the same time → one start; no ping-pong between the two surfaces | ✅ call state from P2, target resolved in the main window | ✅ hang up while the answer arrives; start error shows a hint in the bar **and** rejects |
| P8 `4f8494e` | ✅ entry is removed **only after** a successful send; storage failure keeps everything | ✅ timer + “send now” + app start → one message per target | ✅ store in the main window, bar only shows `collector-state` | ✅ failure → retry every minute, restart with a full store sends, errors reach the bar |
| P9 `0f84fc8` | ✅ list/chat replaced only at the end of a successful open | ✅ `serialize` per host+project: a second tap reuses the running creation | ✅ shared pure function `src/shared/daily.ts`, no reimplementation | ✅ double tap → one task; failing creation leaves meta intact and rejects both callers |
| P11 `11d3362` | ✅ no behaviour change, no state touched | ✅ no error path converted into an empty fallback | ✅ no logic copied into frontend modules | n/a — no async function changed (619 tests kept, none weakened) |

Rule for **all** packages: no `.catch(() => [])`, no `try {} catch {}` with a silent default, no `?? []` that hides a
failure. Where a value may legitimately be empty, “empty” and “failed” are different code paths.

---

## 8. Deviations, interpretations and open points

**Deviations from the plan (all justified in the package reports):**

1. More new modules than the plan named, because `CONTRIBUTING.md` forbids files above ~400 lines (`callVad`,
   `callAudio`, `callSegments`, `callLatch`, `callTiming`, `callAsk`, `callDraft`, `callSpeech`, `speechPause`,
   `barcfg.rs`, `doubletap/bindings.rs`, `barTargets.ts`, `barTargetSettings.ts`, `barTargetEdit.ts`,
   `projectDaily.ts`, `quick/wire.ts`, …).
2. **`src/shared/call.ts` is 479 lines** (target ~400). The phase machine is one coherent automaton; splitting it
   further would only add indirection. Explicitly accepted, not hidden.
3. `⇄` sits in the **footer** next to the target selector, not in the header of sketch 2.9 (space).
4. The **30-minute question applies to every running recording** (latched, held, auto), not only to latched PTT —
   the concern (a 30-minute recording) is mode-independent.
5. After the **5-minute timeout only the recording ends** (draft + hint), the call keeps listening — literal wording
   of the spec.
6. `kind: "tab"` is not sent directly by the bar: a session without a file travels as `kind: "bar"` with a `key`, so
   `showMain` and `quick-sent` keep working.
7. An **OCR error aborts the send** (hint) instead of sending a message without text.
8. Webapp tests cannot import `src/shared` (NodeNext server tsconfig) → webapp-specific pure logic lives in
   `webapp/client/src/views/journalPlan.ts` and is tested there; the shared logic stays covered by
   `src/shared/daily.test.ts`. The webapp **server** imports nothing from `src/shared` (`notifyRule.ts` reimplements
   the small project rule, like `slotGate.ts` does with `parseLimit`).
9. A blocked audio start is recognised **only via a rejection**; a silently suspended `AudioContext` in WKWebView is
   not detectable.
10. Night answers are stored per device in `localStorage` (`pibar.night.<nightKey>`), the collector in
    `localStorage` (`pibar.quick.collected`) — as the plan requires (desktop: main window; webapp: per device).

**Open points for a person:**

- All 14 manual points of [`docs/JOURNAL_BAR_TESTPROTOKOLL.md`](docs/JOURNAL_BAR_TESTPROTOKOLL.md) (the GUI was not
  started). Nr. 7, 9 and 12 additionally need a device (macOS input monitoring, menu bar, phone).
- The **microphone overlap during handover** (bar call ends a main-window call draft-first): there is a short phase
  with two open microphones. Awaiting the draft would break rule 2a (never lose what was heard). Worth a manual look.
- Rust `lib.rs`, `quick.rs` and the macOS parts (event tap, menu bar, windows) compile and their unit tests pass here,
  but the runtime behaviour (double tap, indicator) is only testable in the running app.

---

## 9. Review checklist (section 6 of the plan) — result

| Check point | Result |
|---|---|
| Does every package meet its “done when”, are deviations justified? | ✅ Section 6 + the package reports; `JOURNAL_BAR_TASKS.md` “Stand” is gitignored, so the deviations are reproduced here (section 8) and in the commit messages |
| New Rust `UiPrefs` fields with `#[serde(default)]`? Old `config.json` loads? | ✅ `src-tauri/src/config.rs`: tests “old config without bar gets the defaults”, “partial bar config loads”, “bar fields survive a save”, “journal fields survive a save” |
| No empty day sessions, no duplicates (placeholders respected)? | ✅ `src/main/barTargets.test.ts` (placeholder counts, two concurrent sends → one session), `src/shared/daily.test.ts` (`findDailySession`) |
| Nothing new appears in the bar without a setting (lean)? | ✅ `src/shared/barTarget.test.ts` (defaults = 2.0.0 behaviour), `src/quick/collect.test.ts`, `src/shared/barPick.test.ts` (no `⇄` without alternative) |
| Main window stays in the background for calls and collected sends? | ✅ sent without `showMain` (`src/main/quickCall.ts`, `src/main/collector.ts`); live check open |
| No data loss: draft on hang up/timeout, collector after restart/failure? | ✅ `callDraft`/`call.hangup` tests, `src/main/collector.test.ts` (restart with full store, retry every minute) |
| i18n complete (test), codemap complete (check), files < ~400 lines, header comments? | ✅ i18n test + `check:codemap` green; **exception documented**: `src/shared/call.ts` 479 lines (section 8.2) and old files that were already above the limit before 2.0.1 |
| Webapp server: no imports from `src/shared/`, tests for the push rules? | ✅ `webapp/src/server/notifyRule.ts` + `webapp/test/notifyRule.test.ts`, `push.test.ts` |

---

## 10. Reproduce the verification

```bash
git checkout feat/journal-bar-Qwen-imporved
DEVELOPER_DIR=/Library/Developer/CommandLineTools npm run check      # 619 Vitest, 131 Rust, codemap, version 2.0.1
cd webapp && npm run check                                          # 216 tests, build
npm run check:version && npm run check:codemap                     # 2.0.1 / codemap green
git log --graph --oneline 89c3cf2..HEAD                            # 18 commits, three wave merges
git diff --shortstat 89c3cf2..HEAD                                 # 131 files, +14774/−1317
```