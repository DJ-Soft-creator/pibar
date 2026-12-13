<!--
KOMMENTAR: Dieses Dokument ist Teil eines Vergleichstests/Benchmarks.
Die Umsetzung von Version 2.0.1 wurde jeweils von zwei unabhängigen
Modellen in eigenen Branches erstellt:
  - Qwen:        Branch `feat/journal-bar`
  - Claude Sonnet 5.5: Branch `feat/journal-bar-2.0.1-Claude_Sonnet`
Die nachfolgende Beurteilung bewertet die Qwen-Umsetzung.
Eine unabhängige Instanz soll beide Branches und Beurteilungen
miteinander vergleichen.
-->

# Beurteilung – PiBar 2.0.1 „Journal-Bar“ (Umsetzung durch Qwen)

| | |
|---|---|
| Gegenstand | Branch `feat/journal-bar`, 11 Commits `6de81ed` … `5a422d7` (P1–P10 + Changelog), nicht gepusht, nicht gemerged |
| Grundlage | `JOURNAL_BAR_TASKS.md` (Plan, Abschnitte 2, 4, 6) |
| Umfang | ca. 7.000 geänderte Zeilen in rund 90 Dateien, 26 neue Dateien |
| Geprüft am | 12.12.2026 |
| Methode | Checks in einem eigenen Klon des Branches (Arbeitsordner unverändert), Code-Lesung der Kernmodule, Abgleich mit Plan und „Stand“-Tabelle |

---

## 1. Urteil

**Senior.** Die Arbeit ist auf Senior-Niveau umgesetzt, hat aber einige typische Lücken bei Nebenläufigkeit und Zustand.

**Gesamtnote: 8 / 10.** Merge-reif ist der Branch nach den drei Korrekturen aus Abschnitt 4.1 und einem manuellen Testlauf.

Woran man den Senior erkennt:

- **Architektur:** Reine Logik und Verdrahtung sind sauber getrennt. Aus 26 neuen Dateien sind 9 reine, getestete Module (`daily.ts`, `barTarget.ts`, `barPick.ts`, `barCall.ts`, `collector.ts`, `callSegments.ts`, `callVad.ts`, `barTargets.ts`, `notifyRule.ts`).
- **Kein Kreis-Import:** Zwischen `callMode.ts` und `quickCall.ts` wird er bewusst über einen registrierten Guard vermieden.
- **Projektregeln konsequent eingehalten:**
  - Dateien bleiben unter ~400 Zeilen. `quick/index.ts` (671 Zeilen) und `call.ts` wurden dafür vorbildlich zerlegt.
  - Jede Datei hat einen Kopf-Kommentar.
  - i18n ist vollständig, die Codemap ist gepflegt.
  - Der Webapp-Server importiert nichts aus `src/shared` (`notifyRule.ts` ist eine dokumentierte Kopie mit eigenem Test).
- **Plan verstanden, nicht nur abgearbeitet:** Die Lücken des Plans wurden erkannt und begründet geschlossen.
  - Beim Anruf zusätzliche Events `quick-call-start/stop`.
  - Die Fehlermeldung `note` erreicht die Bar, weil das Hauptfenster hinten bleibt.
  - `notify` wird nicht versehentlich als eigene Einstellung jedes Unterprojekts gespeichert.
- **Ehrliche Dokumentation:** Jede Abweichung steht in der „Stand“-Tabelle. Das Testprotokoll behauptet nichts, was nicht geprüft wurde (13 von 14 Punkten „offen – manuell“).
- **Kleine, saubere Commits:** ein Commit pro Paket nach Conventional Commits, mit aussagekräftigen Commit-Texten.

Was eher nach Mid-Level aussieht:

- **Fehlerpfade beim Sammelspeicher:** An zwei Stellen geht Text verloren (Abschnitt 4.1).
- **Zustand über zwei Fenster:** Den Weg „Hauptfenster speichert alten Stand“ hat die Umsetzung nicht bedacht. Folge: Die Anheft-Einstellung (📌) kann verloren gehen.
- **Gleichzeitiges Senden:** Es gibt kein Lock gegen doppelt angelegte Tages-Sessions.
- **Kaum Praxistest:** Bis auf einen Dev-Konsolen-Test wurde nichts in der laufenden App ausprobiert.
- **Test-Polster:** Ein paar Einzeiler wurden als „reine Funktion“ ausgelagert und getestet (`callTap(running)`, `heldTarget`). Das ist harmlos, bläht aber auf.

---

## 2. Checks (selbst ausgeführt)

| Check | Ergebnis |
|---|---|
| `tsc --noEmit` | ✅ grün |
| `eslint .` | ✅ grün |
| `prettier --check .` | ✅ grün |
| `vitest run` | ✅ 53 Dateien, **421 Tests** grün |
| `check:codemap` | ✅ 1414 Referenzen, 154 Dateien |
| `check:version` | ✅ 2.0.1 überall |
| `vite build` | ✅ |
| `cd webapp && npm run check` | ✅ Typecheck, Tests, Build grün |
| `cargo test` – `doubletap.rs` (separat kompiliert) | ✅ 9 / 9, inkl. „2× ⌥ rechts nur Anruf“, „2× ⌘ rechts nur Bar“ |
| `rustfmt --check` `doubletap.rs`, `config.rs`, `quick.rs` | ✅ |
| `cargo clippy` / komplettes `cargo test` (`config.rs`, `lib.rs`) | ⚠️ **nicht selbst geprüft**: Tauri braucht macOS bzw. WebKitGTK, beides fehlt in der Prüfumgebung. Laut „Stand“ grün; der Code sieht unauffällig aus. |
| Manuelle Tests in der App | ⚠️ 13 / 14 offen (siehe `docs/JOURNAL_BAR_TESTPROTOKOLL.md`) |

---

## 3. Bewertung nach Kriterien

| Kriterium | Note | Kommentar |
|---|---|---|
| Plantreue | 9 | Alle 10 Pakete umgesetzt, Abweichungen begründet und überwiegend sinnvoll |
| Architektur / Modularität | 9 | Sehr saubere Trennung von Logik und Verdrahtung; die Ziel-Auflösung liegt wie geplant im Hauptfenster |
| Code-Lesbarkeit | 9 | Konsistente Benennung, gute Kommentare (eher ausführlich) |
| Tests | 8 | Breit und sinnvoll (Grenzfälle 05:59/06:00, Monats- und Jahreswechsel, Fake-Timer). Abzug: einige triviale Tests; Fehlerpfade des Sammelspeichers nicht getestet |
| Robustheit / Fehlerpfade | 6 | Zwei Wege mit Datenverlust, ein Zustands-Konflikt, eine Race-Condition (4.1 / 4.2) |
| Rückwärtskompatibilität | 9 | Ohne Einstellungen verhält sich die Bar wie vorher; Rust-Defaults per Test abgesichert |
| Doku / Ehrlichkeit | 10 | Stand-Tabelle, ADR 0008, Testprotokoll, Changelog vorbildlich |
| Praxis-Verifikation | 4 | Fast nichts in der echten App getestet |

---

## 4. Befunde

### 4.1 Hoch – vor dem Merge beheben

**H1 – ⌘Enter / „Jetzt senden“ verliert Text, während eine Sammlung gerade gesendet wird.**
`src/main/collector.ts:147`: `sendNow` steigt bei `if (sending) return;` aus, *bevor* der Text gespeichert ist. Die Bar hat das Eingabefeld da schon geleert (`src/quick/collect.ts`, `sendNow`).

- *Szenario:* Der Timer sendet gerade (SSH plus Pi-Start dauern Sekunden), der Nutzer drückt ⌘Enter. Sein Text ist weg.
- *Fix:* Den Eintrag immer zuerst ablegen (`addEntry` + `save`), erst danach prüfen, ob schon gesendet wird. Läuft ein Senden, nach dessen Ende erneut auslösen.

**H2 – Gesammelte Notizen gehen verloren, wenn eine Nachricht mit Anhang scheitert.**
`src/main/index.ts:67`: `takeCollected()` nimmt die Einträge aus dem Speicher und speichert, *bevor* `handleQuick` erfolgreich war. Scheitert `handleQuick` (Host offline, Projekt weg), gibt es nur einen Toast, die Notizen sind gelöscht.

- *Fix:* Die Einträge erst nach erfolgreichem `tab.send` entfernen, etwa mit einer Funktion `takeCollected` → `commit()` / `rollback()`. Alternativ: bei einem Fehler zurücklegen.

**H3 – 📌 (Anheften) kann sich von selbst wieder lösen.**
`src/quick/index.ts:52–59` speichert `ui.bar.pinned` aus dem Quick-Fenster per `api.saveConfig`. Das Hauptfenster hält aber seine eigene Kopie (`state.config`) und überschreibt bei jedem eigenen Speichern den Wert mit dem alten. Das passiert zum Beispiel bei jeder Meta-Änderung oder beim Webapp-Sync (alle 60 s). Beim nächsten Öffnen liest die Bar den alten Wert (`src/quick/index.ts:168`) und ist nicht mehr angeheftet.

- Für `quick_pos` hat das Projekt genau dieses Problem schon gelöst: `save_config` in `src-tauri/src/lib.rs:41` übernimmt den Wert aus Rust.
- *Fix:* Dort `cfg.ui.bar.pinned` genauso aus `config::load` übernehmen und das Anheften über einen eigenen Befehl `set_bar_pinned` speichern. Alternativ: Das Hauptfenster aktualisiert `state.config.ui.bar.pinned` per Event.
- *Hinweis:* Ermittelt durch Code-Lesung, nicht in der App reproduziert.

### 4.2 Mittel – zeitnah beheben

**M1 – Doppelte Tages-Session bei gleichzeitigem Senden möglich.**
`barDayPlan` (`src/main/barTargets.ts`) lädt die Session-Liste per SSH und legt erst danach an. `nameNewSession` schreibt den Namen des Platzhalters erst nach `openSession`. Kommen zwei Sendungen innerhalb dieser Sekunden, legen beide eine Session an. Beispiele: Timer des Sammelspeichers plus normale Nachricht, oder Anruf plus Text.

- Der Anruf selbst ist korrekt serialisiert (`quickCall.ts`, `sending`-Kette); `handleQuick` und der Sammelspeicher sind es nicht.
- *Fix:* Eine Promise-Kette bzw. ein Lock pro Ziel-Schlüssel (z. B. `hostId|name`) in `openBarTarget`.

**M2 – Host kurz nicht erreichbar → neue Tages-Session statt der vorhandenen.**
`src/main/quickBridge.ts:94`: `api.listSessions(hostId).catch(() => [])`. Schlägt das Auflisten fehl, wird „nicht gefunden“ angenommen und eine neue Session geplant. Ist der Host danach wieder da, entsteht eine zweite Tages-Session.

- *Fix:* Den Fehler des Auflistens als Fehler durchreichen („Host nicht erreichbar“), nicht als leere Liste.

**M3 – Sammeln ausschalten mit vollem Speicher: die Einträge hängen.**
`src/main/collector.ts:121, 195, 205`: Ist `collect.enabled` aus, wird nichts mehr gesendet und die Bar zeigt nichts an. Die Einträge bleiben unsichtbar liegen, bis jemand Sammeln wieder einschaltet.

- *Fix:* Beim Ausschalten die vorhandenen Einträge sofort senden oder in der Bar weiter anzeigen.

**M4 – Webapp-Journal nutzt eine eventuell veraltete Session-Liste.**
`webapp/client/src/views/journal.ts:62`: `state.sessions.get(...) ?? listSessions(...)`. Hat der Desktop die Tages-Session gerade angelegt, kennt der Cache sie nicht, und die Webapp legt eine zweite an. Dasselbe passiert, wenn die Session nur als Platzhalter-Key gefunden wird (`found && info`, Zeile 68).

- *Fix:* Vor `findDailySession` immer frisch `list_sessions` aufrufen. Der Aufruf passiert nur einmal pro Tippen auf den Journal-Button.

### 4.3 Niedrig / Hinweise

- **N1 – Gesammelte Notizen werden vorgelesen** (`src/main/collector.ts:89`, `readNext = true`). Wird der Timer zehn Minuten nach der letzten Notiz ausgelöst, spricht die App plötzlich Pis Antwort. Für ein Journal wahrscheinlich unerwünscht; der Plan hat das offengelassen. Empfehlung: für Sammel-Sendungen nicht vorlesen.
- **N2 – `micBlocked`** (`src/shared/barCall.ts:58`) behandelt `NotAllowedError` immer als „fehlende Nutzergeste“. Hat der Nutzer das Mikrofon verweigert, erscheint der Knopf „Anruf starten“, der wieder scheitert. Besser: nach einem Fehlschlag über den Knopf den Hinweis auf die Systemeinstellung zeigen.
- **N3 – Senden schließt eine angeheftete Bar** (Stand P4, Punkt 4), Enter im Sammelmodus aber nicht. Das ist uneinheitlich. Empfehlung: Angeheftet bleibt die Bar auch nach dem Senden offen.
- **N4 – Gefundene Tages-Session wird mit `plan.cwd` = Projektordner geöffnet** (`src/main/quickBridge.ts:65`), nicht mit dem eigenen Ordner der Session. Das ist nur relevant, wenn die Session in einem Unterordner liegt.
- **N5 – Version 2.0.1 statt 2.1.0.** Neue Funktionen wären nach SemVer eine Minor-Version. Der Changelog hatte 2.0.1 schon vorher als „geplant“, das ist also eher eine Entscheidung des Projekts als ein Fehler der Umsetzung.
- **N6 – Ziel „active“ im Sammelspeicher** (`groupOfTarget`): Gesendet wird an die Session, die *beim Senden* aktiv ist, nicht an die beim Sammeln.
- **N7 – Triviale „reine Funktionen“** (`callTap`, `heldTarget`) mit eigenen Tests. Unschädlich, aber kein Mehrwert.
- **N8 – Vite-Chunk `daily-….js` (389 kB):** Rollup hat den gemeinsamen Chunk nach `daily.ts` benannt. Das ist kosmetisch, verwirrt aber beim Debuggen.

### 4.4 Lücken im Plan (nicht der Umsetzung anzulasten)

- **Web-Push nur für Sessions, die in der Webapp laufen:** `push.ts settled()` reagiert nur auf Pi-Prozesse des Webapp-Servers. Eine Tages-Session, die über die Desktop-Bar läuft, schickt deshalb auch mit `notify: "on"` **keinen** Push aufs Handy. Abschnitt 2.7 des Plans hat das nicht klar gesagt. Das sollte in die Doku, oder es wird später ein Desktop → Webapp-Signal gebaut.
- **Vorlesen beim Sammeln (N1)** und **Anheften beim Senden (N3)** waren im Plan nicht festgelegt.

---

## 5. Abweichungen vom Plan – Einschätzung

| Abweichung | Einschätzung |
|---|---|
| Zusätzliche Module (`callVad`, `callAudio`, `barPick`, `barCall`, `projectDaily`, `quick/state\|dom\|size`, `readAloud`) | ✅ richtig, wegen der 400-Zeilen-Regel und um Zirkel-Imports zu vermeiden |
| 30-Min-Frage für jede Aufnahme, nicht nur eingerastet | ✅ sinnvoller als der Plan |
| Nach 5 Min ohne Antwort endet nur die Aufnahme, der Anruf hört weiter | ✅ nachvollziehbar |
| `quick-call-start/stop` als zusätzliche Events | ✅ nötig; Plan-Lücke erkannt |
| Journal-Felder nur bei Hauptprojekten | ✅ konsistent mit „daily erbt nicht“ |
| `last` wird in der Bar aufgelöst; `kind:"bar"` mit `last` weicht im Hauptfenster auf „neu“ aus | ⚠️ Der Ausweichweg ist im Normalfall unerreichbar. Besser wäre ein klarer Fehler statt einer stillen neuen Session |
| Ein Anruf in einer Hintergrund-Session (`detached`) wird abgelehnt | ✅ richtig |
| Manuelle Ziel-Wahl wird nicht mehr in localStorage gemerkt | ✅ spec-konform (gilt bis zum Schließen) |

---

## 6. Empfehlung vor dem Merge

1. H1, H2, H3 beheben, mit je einem Test (H1/H2 als Test der Speicher-Logik, H3 als Rust-Test in `save_config`).
2. M1 (Lock pro Ziel) und M2 (Listenfehler nicht als „leer“ werten) beheben. Beides verhindert doppelte Tages-Sessions, das Kernversprechen der Funktion.
3. Die manuelle Testliste in der App durchgehen, mindestens Punkte 2, 3, 6, 7, 8, 11 und 14, und `docs/JOURNAL_BAR_TESTPROTOKOLL.md` ausfüllen.
4. Auf dem Mac `npm run check` komplett laufen lassen (clippy und `cargo test` für `config.rs`/`lib.rs`).
5. N1 und N3 kurz entscheiden. Den Hinweis zu Web-Push (4.4) in README und ADR aufnehmen.

---

## 7. Fazit

Die Umsetzung ist strukturiert, gut getestet und vorbildlich dokumentiert. Den Plan hat Qwen verstanden und an mehreren Stellen klug ergänzt. Die Schwächen liegen dort, wo sich auch erfahrene Entwickler ohne Praxistest verschätzen: Fehlerpfade, gleichzeitige Zugriffe und Zustand, der über zwei Fenster geteilt wird. Nach den fünf Korrekturen aus 4.1 und 4.2 und einem manuellen Testdurchlauf ist der Branch merge-reif.
