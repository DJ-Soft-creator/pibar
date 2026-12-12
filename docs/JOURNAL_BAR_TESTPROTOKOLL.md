# Testprotokoll: PiBar als Journal (Version 2.0.1)

Stand: 2026-12-12 · Basis 89c3cf2 (v2.0.0 plus Call-Modus) · Branch `feat/journal-bar-2.0.1-Claude_Sonnet`

**Ehrlicher Stand:** Es wurde **nichts in der laufenden App geprüft** (weder Mac-App noch Webapp im Browser, kein
Mikrofon, kein Push aufs Handy). Alles, was unten als `automatisiert` steht, ist Logik, die durch Vitest- bzw.
`node:test`-Tests der Testdatei belegt ist. Die Oberfläche, das Zusammenspiel der Fenster, Audio und die Rust-Teile
bleiben `offen – manuell`. Nichts in diesem Protokoll ist „manuell geprüft“.

Legende: `automatisiert` = Logik durch Test belegt (Datei, Testname) · `offen – manuell` = in der App zu prüfen.
Jeder Punkt hat also meist beides: den automatisierten Teil und den offenen Teil in der App.

Läufe der Checks (2026-12-12, Umsetzungsumgebung Linux): siehe Abschnitt „Checks“ am Ende.

## Die 14 Punkte (Abschnitt 5 des Plans)

### 1. Ohne neue Einstellungen verhält sich die Bar wie in 2.0.0

Modus `last`, kein Umschalter, kein Sammeln.

- `automatisiert`: `src/shared/barTarget.test.ts` „anything missing gives today's behaviour“;
  `src/shared/barView.test.ts` „slotTarget gives null for an alternative that is off“;
  `src/shared/collectRules.test.ts` „with collecting off everything sends as before“.
  Rust (nur im Wegwerf-Crate): `config.rs` `old_config_without_bar_gets_the_defaults`.
- `offen – manuell`: Bar ohne Einstellungen ansehen: kein `⇄`, keine Sammelzeile, Ziel wie bisher. Neu und bewusst
  immer sichtbar ist nur der Knopf 📌 (Plan 2.5).

### 2. Modus `day`: erste Nachricht des Tages legt `YYYY-MM-DD_Journal` an, die zweite landet in derselben

- `automatisiert`: `src/main/barTargets.test.ts` „the first message creates it once, in the project folder, named; the
  second one finds it again“, „two messages at the same moment still make one session“, „after its tab was closed the
  placeholder opens again under its stable id, without asking the host“, „a day session that exists as a file (created
  on the phone) is opened, not created“, „another day gets another session“;
  `src/shared/barResolve.test.ts` „first send of the day: nothing found creates the session in the project folder,
  named“, „the second send finds what the first one created (placeholder, then its tab, then the file)“.
- `offen – manuell`: in der App zwei Nachrichten senden, in der Session-Liste genau eine Tages-Session sehen, Name und
  Projektordner prüfen.

### 3. 00:30 mit „nachfragen“: Frage erscheint einmal; „Weiter“ gestern; um 06:00 neu

- `automatisiert`: `src/shared/daily.test.ts` „night ask: 05:59 asks (yesterday proposed), 06:00 does not“, „asks only
  when yesterday's session exists; else today counts silently“, „an answer decides, the question is gone“, „spec
  example: 01:00 answer new → the 12th; at 06:00 it is the same day, so the same session“, „is one key per night, so an
  old answer never matches a new night“;
  `src/shared/barDay.test.ts` „asks when yesterday's session exists and nobody answered“, „the answer decides and ends
  the question“, „from the switch time on it is today again (05:59 asks, 06:00 does not)“;
  `src/shared/barView.test.ts` „blocks the send for pick, the open question and a list that is still loading“.
- `offen – manuell`: Uhrzeit in der Nacht (oder Systemzeit) setzen, Bar öffnen: Frage erscheint beim Öffnen, genau
  einmal, Senden bis zur Antwort gesperrt; „Weiter“ landet in der gestrigen Session; nach 06:00 gilt der neue Tag.

### 4. Alternative an: `⇄` sichtbar, wechselt Ziel; nach der Wechselzeit wieder Standard; Alternative aus: kein Knopf

- `automatisiert`: `src/shared/barView.test.ts` „the alternative stays until the day changes“, „goes back to the
  standard at the switch time“, „the standard without a saved choice, without an alternative, or when the standard
  was saved“, „slotTarget gives null for an alternative that is off“; `src/main/barTargets.test.ts` „no project, mode
  choose-every-time, switched-off alternative: each says what to do“.
- `offen – manuell`: Knopf sichtbar/unsichtbar (`slotBtn.hidden` in `src/quick/targets.ts` nur gelesen, nicht
  ausgeführt), Umschalten, Rückfall zur Wechselzeit, Beschriftung „Standard“/Name der Alternative.

### 5. `pick`: Senden gesperrt bis gewählt. `new`: jede Nachricht eine neue Session

- `automatisiert`: `src/shared/barView.test.ts` „blocks the send for pick, the open question and a list that is still
  loading“; `src/main/barTargets.test.ts` „mode new: every message a new session in the project, named by the naming
  setting“; `src/shared/barResolve.test.ts` „new: a new session in the project folder, named like the new-session
  dialog names it“, „last without a known session starts an unnamed new session on the first host; pick must name a
  session“.
- `offen – manuell`: Sperre des Senden-Knopfs und Anzeige „Session wählen …“; drei Nachrichten = drei Sessions.

### 6. 📌: bleibt bei Fokusverlust offen; Esc blendet aus

- `automatisiert`: nichts (Fenster-Verhalten, `stayOpen` in `src/quick/index.ts` und
  `set_bar_pinned` in `src-tauri/src/lib.rs` haben keinen Test).
- `offen – manuell`: Anheften, Fokus wegnehmen: Bar bleibt; Esc und Bar-Shortcut blenden aus; Zustand nach Neustart
  der App erhalten (`ui.bar.pinned` gehört dem Rust-Kern, `save_config` behält den Wert auf der Platte).

### 7. 2× ⌥ rechts: Bar + Anruf; erneut: auflegen. 2× ⌘ rechts: nur Bar. Konflikt in den Einstellungen abgelehnt

- `automatisiert`: `src/shared/barTarget.test.ts` „the same key conflicts“, „option vs rightOption and command vs
  rightCommand conflict, in both directions“, „different keys and the off state do not conflict“;
  `src/shared/quickCall.test.ts` „starts a call when none runs and hangs up when one does“, „asks the night question
  again instead of starting around it“, „the shortcut goes on only where the audio runs, else the big button shows“.
  Rust (nur im Wegwerf-Crate): `doubletap.rs` `both_bindings_fire_only_their_own_key`,
  `overlapping_keys_fire_the_bar_only`, `right_option_only`, `a_binding_that_is_off_never_fires`.
- `offen – manuell`: echte Tasten (CGEventTap, Eingabeüberwachung), Event `quick-call` aus `call_quick` in
  `src-tauri/src/quick.rs`, Start ohne Klick (großer Knopf „Anruf starten“, falls WKWebView das Mikrofon blockiert),
  Konfliktmeldung in den Einstellungen.

### 8. Anruf: ⏸/▶ in jeder Phase laut Tabelle 2.4; 🔒 einrasten, lösen → gesendet; Auflegen während Aufnahme → Entwurf

- `automatisiert`: `src/shared/callSegments.test.ts` „pause: one thing per phase“, „every phase is covered by pause,
  and play undoes exactly that“, „play reads a held answer only if one has arrived“, „hang up keeps what was said as a
  draft while recording and while it is understood“; `src/shared/callControl.test.ts` „while listening: the microphone
  is ignored until play“, „while recording: stands still, the clock stops, play goes on, the text is sent in order at
  the end“, „while Pi thinks: the answer is held, play reads it“, „while the answer is read: the reading holds at its
  place and goes on there“, „while recording: what was said becomes a draft, nothing is sent, the microphone is
  released“, „🔒 lets go of the button; 🔒 again sends“, „the talk button ends a locked recording and sends it“;
  `src/shared/speechQueue.test.ts` „pause holds, resume goes on at the same place (engine honours resume)“, „speaks the
  current sentence again when the engine ignores resume“.
- `offen – manuell`: mit echtem Mikrofon und Vorlesen (WKWebView: `speechSynthesis.resume()`-Macke), Anrufleiste in
  Hauptfenster, Bar und Webapp.

### 9. Aufnahme sichtbar (Punkt + Zeit), `🎙` in der Menüleiste; Bar ausgeblendet: Anruf läuft weiter

- `automatisiert`: nur die Zeitlogik: `src/shared/callSegments.test.ts` „formats minutes and seconds, hours from 60
  minutes“, „counts only the time the recording runs“. Rust (nur im Wegwerf-Crate): `indicator.rs`
  `both_sources_show_together`, `set_switches_one_source_and_keeps_the_other`.
- `offen – manuell`: roter pulsierender Punkt und „Aufnahme 02:14“ in der Anrufleiste, `🎙` (auch zusammen mit `🖥 Pi`) in
  der Menüleiste, Bar mit Esc ausblenden: Anruf und Aufnahme laufen weiter (`backgroundThrottling: disabled` des
  Quick-Fensters in `src-tauri/tauri.conf.json`).

### 10. 30-Min-Frage (per Dev-Schalter auf 1 Min kürzbar); ohne Antwort → Entwurf, nichts gesendet

- `automatisiert`: `src/shared/callControl.test.ts` „asks after 30 minutes with a soft tone, not before“, „Continue:
  the recording goes on and asks again 30 minutes later“, „End: the recording ends and is sent“, „no answer within 5
  minutes: it stops, the text is a draft, nothing is sent, the call goes on“, „a locked recording that is sent before
  30 minutes never asks“; `src/shared/callSegments.test.ts` „is 30 + 5 minutes, shortened by the dev switch“, „no answer
  within 5 minutes: timeout once, nothing else after“.
- `offen – manuell`: Dev-Schalter `localStorage.setItem("pibar-dev-latch-ms", "60000")` im Fenster, dann einrasten und
  warten. Bekannt: ist die Bar ausgeblendet, kommt nur der Ton; die Frage steht beim nächsten Öffnen da.

### 11. Sammeln: Enter sammelt, ⌘Enter sendet sofort, Diktat sammelt, Countdown sichtbar, Neustart verliert nichts

- `automatisiert`: `src/shared/collectRules.test.ts` „Enter collects a text“, „⌘Enter and the send button send now
  (the collection goes along, decided by the main window)“, „an attachment or screenshot always goes now, also on
  Enter“, „sends a group X minutes after its LAST note, separately per target“, „a failed group is tried again after a
  minute, not before“, „after a restart, whatever is due goes out“, „waits, with the seconds left“;
  `src/shared/collector.test.ts` „works across a restart: old entries are due at once“, „a missing or broken store gives
  no notes“, „heading with the count, then each note with its time, separated by blank lines“.
- `offen – manuell`: Diktat-Haken (`onDictated` in `src/shared/voice.ts`, kein Test), Anzeige `◷ 3 gesammelt · sendet in
  7:12`, Liste mit ⌄, App neu starten und prüfen, dass nichts verloren ist, Fehlschlag-Hinweis „neuer Versuch“.

### 12. Benachrichtigung: Session „Aus“ → nichts; „An“ → Push auch ohne vorheriges Öffnen am Handy; Projekt-Standard wird vererbt; neuer Dialog speichert nur Abweichungen

- `automatisiert`: `src/shared/barTarget.test.ts` „the session's own choice wins over everything“, „then the project; a
  subproject inherits unless it keeps its own“; `webapp/test/push.test.ts` „notify per session and project: on pushes
  without a watch, off never, empty as before, a subproject inherits“; `webapp/test/notifyPolicy.test.ts` „notifyOf:
  own choice, then the project's, else undefined“, „notifyOf: a subproject inherits unless it owns the setting“;
  `src/shared/sessionStartMeta.test.ts` „saves the deviation“, „an unchanged box writes no meta at all“.
- `offen – manuell`: Desktop-Mitteilung und Ton (`notifyFor` in `src/main/activity.ts` nur gelesen), echter Web-Push
  auf ein Handy, Dialoge (Desktop und Webapp). Bekannt: Der Webapp-Server kennt keinen Session-Besitzer; „An“ am
  Projekt pusht an alle Nutzer mit Abo und Rechten im Ordner.

### 13. Webapp: Journal-Button öffnet/legt die Tages-Session an, 📞 startet den Anruf (oder zeigt den Startknopf)

- `automatisiert`: `webapp/test/journalLogic.test.ts` „only projects with day sessions offer a journal“, „a day session
  starts in the folder of the main project; a subproject receives it“, „the night answer is kept per night key and
  only keep/new count“, „an open day chat without a file is recognised, anything else is not“.
- `offen – manuell`: im Browser/auf dem iPhone (kein Browsertest gelaufen): Knopf nur bei Journal-Projekt, Nacht-Frage
  als Sheet, Öffnen/Anlegen, 📞, iOS-Fallback „Anruf starten“, Sperre „Nur lesen / Übernehmen“ bei am Desktop offener
  Session.

### 14. Hauptfenster-Anruf und Bar-Anruf schließen sich gegenseitig aus

- `automatisiert`: `src/shared/quickCall.test.ts` „a call that starts ends the one of the other side“, „a second start
  of the same side ends nothing else“, „only the holder frees the slot: a call that was ended by the other one does
  not“.
- `offen – manuell`: Anruf im Hauptfenster starten, dann Bar-Anruf (und umgekehrt); der erste endet, Menüleiste `🎙`
  stimmt.

## Rust-Prüfung auf dem Mac

Das Tauri-Crate konnte in der Umsetzungsumgebung **nicht kompiliert** werden (`gdk-3.0` fehlt, kein root). Geprüft
wurden nur:

- `cargo fmt` (Formatierung), und
- Wegwerf-Crates für `config.rs`, `doubletap.rs` und `indicator.rs` (deren Tests und `clippy` waren grün).

Nicht kompiliert und nicht getestet: `lib.rs`, `quick.rs` und alle macOS-Teile (CGEventTap, Menüleiste, Fenster).

**Auf dem Mac einmal ausführen:**

```bash
chmod 755 scripts/rust-manual-check.sh   # Berechtigungen sollen 755 sein
./scripts/rust-manual-check.sh
```

Das Skript läuft in `src-tauri/` und führt `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` und
`cargo test` aus, meldet je Schritt `OK` oder `FEHLER` (`ERROR`), fasst am Ende zusammen und endet mit Exit-Code 1,
wenn ein Schritt fehlschlägt. Ergebnis hier eintragen:

| Schritt | Ergebnis |
|---|---|
| `cargo fmt --check` | offen – manuell |
| `cargo clippy --all-targets -- -D warnings` | offen – manuell |
| `cargo test` | offen – manuell |

### Manuelle Rust-Checkliste

| Datei | Zu prüfen | Ergebnis |
|---|---|---|
| `src-tauri/src/config.rs` | Eine **alte `config.json`** (aus 2.0.0, ohne `ui.bar`, ohne `daily`/`notify`) lädt ohne Fehler und ohne Backup-Meldung; nach dem Speichern sind die neuen Felder mit Standardwerten da; unbekannte Felder an Projekten/Sessions bleiben erhalten. | offen – manuell |
| `src-tauri/src/doubletap.rs` | **2× ⌥ rechts** löst `quick-call` aus (Bar + Anruf), **2× ⌘ rechts** öffnet nur die Bar; mit gleicher Taste für beides lehnen die Einstellungen ab; mit `callTap = off` passiert bei ⌥ nichts. | offen – manuell |
| `src-tauri/src/quick.rs` | `show_quick` und `call_quick` zeigen die Bar an der richtigen Stelle; Event `quick-call` kommt im Quick-Fenster an; angeheftete Bar bleibt bei Fokusverlust offen. | offen – manuell |
| `src-tauri/src/lib.rs` | Befehle `set_call_tap`, `set_bar_pinned`, `indicator_set` sind registriert und aus der UI aufrufbar; `save_config` überschreibt `ui.bar.pinned` nicht. | offen – manuell |
| `src-tauri/src/indicator.rs` | Menüleiste zeigt `🎙` solange ein Anruf läuft, `🖥 Pi` bei Bildschirmfreigabe, beides zusammen, und nichts, wenn beides aus ist. | offen – manuell |
| `src-tauri/tauri.conf.json` | Quick-Fenster mit `backgroundThrottling: disabled`: ein Anruf läuft weiter, wenn die Bar ausgeblendet ist; Version 2.0.1. | offen – manuell |
| 📌 | Angeheftet, App beenden und neu starten: Bar ist weiterhin angeheftet. | offen – manuell |

## Checks (automatisiert, Umsetzungsumgebung Linux, 2026-12-12)

| Check | Ergebnis |
| --- | --- |
| `npm run check:web` (tsc, eslint, prettier, vitest, Codemap, Version) | grün: 57 Testdateien, 586 Tests; Codemap ok; Version 2.0.1 ok |
| `npx vite build` | grün |
| `cd webapp && npm run check` | grün: 206 Tests, Build ok |
| `cargo fmt --check` (`src-tauri/`) | grün |
| `cargo clippy`, `cargo test` (Tauri-Crate) | nicht gelaufen (`gdk-3.0` fehlt); nur Wegwerf-Crates in früheren Paketen, siehe oben |
| Irgendetwas in der laufenden App | nicht gelaufen |
