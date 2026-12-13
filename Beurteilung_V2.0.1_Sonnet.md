<!--
KOMMENTAR: Dieses Dokument ist Teil eines Vergleichstests/Benchmarks.
Die Umsetzung von Version 2.0.1 wurde jeweils von zwei unabhängigen
Modellen in eigenen Branches erstellt:
  - Qwen:        Branch `feat/journal-bar`
  - Claude Sonnet 5.5: Branch `feat/journal-bar-2.0.1-Claude_Sonnet`
Die nachfolgende Beurteilung bewertet die Claude-Sonnet-Umsetzung.
Eine unabhängige Instanz soll beide Branches und Beurteilungen
miteinander vergleichen.
-->

# Beurteilung – PiBar 2.0.1 „Journal-Bar“ (Umsetzung durch Claude Sonnet)

| | |
|---|---|
| Gegenstand | Branch `feat/journal-bar-2.0.1-Claude_Sonnet`, 11 Commits `b19f586` … `4be022d` (P1–P10 + Changelog-Metadaten), nicht gepusht, nicht gemerged |
| Basis | `89c3cf2` (v2.0.0 + Call-Modus aus `webapp-rebuild`, Commits von g-dave) – bewusst gewählt, der Plan setzt den Call-Modus als vorhanden voraus |
| Grundlage | `JOURNAL_BAR_TASKS.md` (Plan: Abschnitte 1, 2, 4, 5, 6) |
| Umfang | ca. 10.400 Insertions / 974 Löschungen in 92 Dateien (89c3cf2..e4ef50e) + Dokumentations-Commit |
| Geprüft am | 13.12.2026 |
| Methode | Eigener Klon des Branches in `/tmp/pibar-review-sonnet`; alle Checks selbst ausgeführt (root: 586 Vitest-Tests, Webapp: 206 node:test, `cargo test`: 135, `cargo clippy -D warnings`: clean, fmt: clean – **alle grün auf macOS**); vier parallele Detail-Reviews (Shared-Logik, Desktop-Verdrahtung, Rust + Doku, Webapp) mit Belegen auf Dateilangenebene; Abgleich mit Plan und „Fertig wenn“-Kriterien |
| Ausgeschlossen | Branch `feat/journal-bar` und deren Beurteilung – wie angewiesen ignoriert |

---

## 1. Urteil

**Senior – klar.** Die Umsetzung ist auf Senior-Niveau: Architekturtrennung, Testtiefe, Fehlerkultur und
Dokumentationsehrlichkeit sind durchgängig. Es wurden in vier Detail-Reviews **keine kritischen Fehler**
(Critical) gefunden; alle festgestellten Mängel sind Randfälle oder Politur („should fix“).

**Gesamtnote: 9 / 10.** Abzug vor allem, weil (1) der Branch in der Umsetzungsumgebung nie kompiliert wurde
(auf macOS nachgeprüft: kompiliert, Tests und Clippy grün), (2) eine Handvoll stiller Drift-/Race-Fälle
offen bleibt und (3) das Rust-Crate `config.rs` ungebremst weiter gewachsen ist.

Merge-reif nach dem manuellen Testlauf aus dem Testprotokoll (14 Punkte) plus den Korrekturen aus Abschnitt 4.

---

## 2. Woran man den Senior erkennt (mit Belegen)

### 2.1 Architektur-Disziplin

- **Reine Logik strikt von Verdrahtung getrennt.** Jede Verzweigung (Ziel-Planung `barResolve.ts`, Slot-Regeln
  `quickCall.ts`, Enter/⌘Enter/Anhang `collectRules.ts`, Nacht-Tag `daily.ts`/`barDay.ts`) ist eine testbare
  Pure-Funktion in `src/shared/`; DOM- und Tauri-Code nur in dünnen Adaptern. Genau das Grundmuster des Plans –
  konsequent durchgehalten.
- **Aufteilung von `src/quick/index.ts` (627 Zeilen) vorbildlich** in 12 Module (`state`, `window`, `models`,
  `attach`, `targets`, `lists`, `lastSession`, `night`, `submit`, `collect`, `call`, `index` = 163 Zeilen nur
  Verdrahtung). Neue Dateien alle unter der 400-Zeilen-Regel (größtes: `targets.ts` 392).
- **Keine Zirkel-Imports**, bewusst gelöst: `state.ts` als Shared-Object statt geteilter Variablen;
  `callMode.ts` exportiert `setCallStartGuard`, das `quickCall.ts` registriert (nur eine Richtung).
- **Die schweren Probleme des Plans richtig gelöst:**
  - *Keine Doppelten/leeren Tages-Sessions:* 4-Stufen-Kette offene Tabs → Platzhalter → Host-Liste → anlegen
    (`barResolve.ts`), plus serialisierte Auflösungs-Queue (`src/main/barTargets.ts`) – Test „two messages at the
    same moment still make one session“.
  - *Ein Anruf app-weit:* geteilter Slot (`callSlot.ts` + `quickCall.ts`), Besitzer-Wechsel Bar ↔ Hauptfenster,
    Menüleisten-🎙 folgt dem Slot.
  - *Verlustfreier Sammelspeicher:* localStorage im Hauptfenster, überlebt Neustart, Retry jede Minute,
    Fehlschlag behält Einträge (`collector.ts`, `collectRules.ts`).

### 2.2 Defensive Programmierung

- Reparatur-Funktionen für jede Eingrenze: `cleanBar`/`cleanDaily` reparieren kaputte Werte
  (`"24:00"`, `{pattern: 5}`, Pfad-Zeichen im Muster …) – idempotent, input-seitig unveränderlich, explizit getestet.
- Strukturierte Fehler statt Exceptions: `planBarTarget` liefert `BarError`-Gründe, alle „gone“-Pfade
  (Projekt, Host, Preset, Tab) führen zu Toast-fähigen Meldungen statt Abstürze.
- Rust: `save_config` (`lib.rs:42`) schützt `quick_pos` **und** `bar.pinned` gegen stale TS-Saves;
  `indicator.rs` poison-safe Locks; `doubletap.rs` mit deterministischen Tests (explizite Zeitstempel, keine `sleep`).

### 2.3 Testqualität – deutlich über Happy-Path

586 + 206 + 135 Tests, alle grün. Die Tests zielen auf die eigentlichen Risiken statt auf Zeilenabdeckung:

- **Grenzzeiten** 05:59/06:00 in beide Richtungen, Mitternacht, Monats-/Jahreswechsel, Schalttag 2028-02-29,
  switchAt `00:00`, das komplette Spec-Beispiel „01:00 Neu → 06:00 dieselbe Session“.
- **Concurrency/Races:** zwei gleichzeitige Nachrichten → eine Session; Slot-Verlierer gibt den Slot nicht frei;
  Ack-Timeouts mit Fake-Timern; Retry-Fenster bei exakt `RETRY_MS`.
- **Korrupte Persistenz:** defekter Collector-Store, ungültige `daily`-Werte, `2026-02-30`, fremde `kind`-Werte.
- **Vererbung/Konflikte:** `notify`-Vererbung inkl. `own`-Override und **Zyklus-Schutz** (Server, getestet),
  „Neue Session“ speichert nur Abweichungen.
- Rust: Old-Config-Test, Round-Trip-Test (fängt Feldverlust beim Rust-Save – genau die im Plan gefürchtete
  `#[serde(default)]`-Falle), beide Doppeltipp-Belegungen gleichzeitig (⌘ rechts nur Bar, ⌥ rechts nur Anruf).

### 2.4 Dokumentationsehrlichkeit (für einen externen Reviewer der wichtigste Punkt)

- Der **Changelog-Eintrag [2.0.1] ist ein echtes Review-Dokument**: je Funktion Spec-Nr., Dateien, Shell,
  Paket + Commit, Prüfstatus (`automatisiert`/`offen – manuell`). Alle von mir Stichprobenartig geprüften
  Zahlenbehauptungen (Diff-Statistik, Paket-Hashes, Dateigrößen) sind **faktisch korrekt**.
- Das **Testprotokoll** sagt offen: „Es wurde nichts in der laufenden App geprüft“ – 13× „offen – manuell“,
  jeder Punkt mit benanntem Test als automatisierter Teils absicherung. Nichts wird wegdefiniert.
- Die Unbequemlichkeit „Rust nicht kompiliert“ wird selbst benannt und mit `scripts/rust-manual-check.sh`
  kompensiert. **Nachprüfung auf macOS: Crate kompiliert, `cargo test` 135 grün, `clippy -D warnings` clean** –
  die Aussagen waren also zu pessimistisch, aber nicht falsch.
- ADR 0008, Codemap (1466 Symbol-Referenzen, Check grün), README de/en, Version 2.0.1 an allen Stellen
  (`check:version` grün), „Stand“-Tabelle mit begründeten Abweichungen je Paket.

### 2.5 Projektregeln

- Kopf-Kommentar auf jeder neuen Datei, erklärt Zweck + Spec-Bezug + Abgrenzung (vorbildlich: `indicator.rs`,
  `notifyPolicy.ts`, `journalLogic.ts`).
- i18n vollständig: alle neuen UI-Texte `t("English")` + DE-Eintrag, 1118+ Keys gegen den Wörterbuchtest geprüft;
  Rust-Strings durch `tr(en, de)`.
- Webapp-Server importiert **nichts** aus `src/shared/` – die nötige Kopie (`notifyPolicy.ts`) ist dokumentiert
  und auf beiden Seiten mit Tests abgesichert (genau die im Plan geforderte `slotGate.ts`-Musterlösung).
- Ein Commit pro Paket (P1–P10), Conventional Commits; Version hebt nur P10 auf 2.0.1 – wie vorgeschrieben.
- Plan verstanden, nicht nur abgearbeitet: Lücken geschlossen und begründet (zusätzliche Events
  `quick-call-begin/stop` für den Slot-Besitz, Fehler-Rückkanal `quick-failed`/`CallAck.error`, weil das
  Hauptfenster bei Anrufen hinten bleibt).

---

## 3. Was gegen ein makelloses Bild spricht (Warnings, alle „should fix“)

**Shared-Logik**
- `collector.ts`: IDs aus `Date.now()+random`, kein Dedupe in `parseEntries`; `kind`-Werte nicht whitelist-geprüft.
- `barResolve.ts:174` Positionsvariable `bar` schattiert die Config-Bedeutung (Namenschema).
- `wav.ts` mischt DOM/WebAudio-Code in eine als „pure“ geführte Datei (`toWav` ungetestet).

**Desktop-Verdrahtung**
- **Busy-Race beim Anhängen** (`src/main/collector.ts:131`): Ist eine Gruppe beim Anhang-Sofortsenden gerade busy,
  geht die Nachricht ohne Sammlung raus, die Sammlung kurz danach separat – keine Verluste, aber Zwei-Nachrichten-
  Splitterung statt „eine Nachricht, Sammlung vorne“.
- **Doppelbereitschaft nach Fehlschlag:** Einträge bleiben im Store (Retry) **und** der Text geht per
  `quick-failed` zurück in die Bar-Eingabe – Nutzer-Enter könnte Doppelzustellung erzeugen.
- Stiller Degradationspfad: `cleanTarget` wandelt `day` ohne Projekt **still** zu `last` – der Fehlerzweig
  `day-no-project` ist damit praktisch unerreichbar, obwohl der Plan „verständlich melden“ will.
- Blockierter Call-`begin` sperrt bis 120 s alle Anruf-Aktionen der Bar.

**Rust**
- `config.rs` ohne Clamp/Enum-Validierung an der Grenze (`minutes` 0/9999, `mode: "dee"` überleben Rust,
  Reparatur nur in TS); `config.rs` wächst auf 1060 Zeilen (Projektregel ~400 – Vorbestand war 924, verschärft).
- `alternative` ohne `skip_serializing_if` schreibt `"alternative": null` bei jedem Save.
- `Info.plist`-Mic-Text spricht nur von Diktat – seit 2.0.1 nimmt die Bar auch für Anrufe/Aufnahmen auf
  (App-Store-relevant, im Changelog nicht genannt).

**Webapp**
- **Subprojekt verliert `daily` beim Speichern** (`sessionsProjectDialog.ts:253`), obwohl Desktop P5 explizit
  „Unterprojekte behalten einen vorhandenen `daily`-Wert“ hält – Journal-Button kann nach Bearbeitung verschwinden;
  inkonsistent zwischen Shells.
- `newSession.ts`-Notify-Fallback fest `"on"` statt Desktop-`ui.notifyDone`-Ableitung – kleine, **nicht im „Stand“
  gelistete** Abweichung.
- `callWanted`-Flag mit 15-s-Fenster: ein 📓-Klick kurz nach 📞 kann einen Anruf überraschend starten.
- Server `notifyPolicy` liest `meta.subproject` nur von der Session, Desktop folgt `parentKey` – Drift in seltenen
  Familien-Konstellationen.
- Scope-Creep: `newSession.ts` bekam neben dem geforderten Haken auch Gruppe/Farbe/Preset-Merken – funktional
  ok, aber nicht im Paketschnitt genannt.

**Bestand, nicht verschuldet, aber im Review zu nennen:** `sessionTab.ts` (2079 Z.), `sessions.ts` (1782 Z.),
`settings.ts` (973 Z.), `api.ts` (897 Z.) liegen weit über der 400er-Regel – Vorbestand, im Branch unverändert bzw.
nicht schlechter.

---

## 4. Empfehlung

### 4.1 Korrekturen vor dem Merge (klein, alle befristet)

1. Subprojekt-Speichern: vorhandenen `daily`-Wert in `sessionsProjectDialog.ts` erhalten (Desktop-Verhalten).
2. Busy-Race + Doppelbereitschaft im Sammelspeicher ansprechen (`src/main/collector.ts`) – mindestens den
   Fehlschlag-Pfad konsistent machen (entweder Store-Retry ODER Rückgabe in die Bar, nicht beides).
3. `day`-ohne-Projekt nicht still zu `last` degradieren, sondern melden (oder den toten Fehlerzweig entfernen).
4. `Info.plist`-Mic-Zwecktext aktualisieren.
5. Im Changelog/Testprotokoll Nachtrag: Rust auf macOS kompiliert, `cargo test`/`clippy` grün (Befund vom
   Umgebungsproblem entkoppeln), `notifyDone`-Fallback-Unterschied als Abweichung listen.

### 4.2 Vor Merge zwingend

- Manueller Testlauf der 14 Punkte aus `docs/JOURNAL_BAR_TESTPROTOKOLL.md` auf dem Mac (App + Webapp + Mikrofon +
  Push) – von Claude selbst korrekt als offen deklariert; `scripts/rust-manual-check.sh` laufen lassen.

### 4.3 Backlog (nicht merge-blockierend)

- `config.rs` aufteilen (`config_bar.rs`), Rust-Grenze validieren (`minutes`-Clamp, `mode`-Enum).
- Geteilte Testvektoren Desktop ↔ Webapp-Server-Kopie, damit die „Kopie bleibt synchron“-Strategie prüfbar wird.
- `sessionTab.ts`/`sessions.ts`-Aufteilung (Projektregel, Bestand).

---

## 5. Junior oder Senior? – Begründung in einem Absatz

Ein Junior hätte die Randzeiten des Nacht-Plans systematisch nicht abgedeckt, die Doppelten-Vermeidung ohne
serialisierte Queue gebaut, den Sammelspeicher bei Fehlschlag ohne Retry-Design gelöst oder die Bar-Datei einfach
weiter wachsen lassen. Hier ist das Gegenteil der Fall: jede schwierige Entscheidung (Zielauflösung nur im
Hauptfenster, ein Anruf app-weit, verlustfreier Speicher, Zirkelimport-freie Modulzerlegung, Server-Kopie mit
Doppeltest) ist erkannt, sauberarchitektonisch gelöst und mit genau dem Test abgesichert, der den jeweiligen
Risiko­fall abbildet. Dazu kommt eine Seltenheit: die Arbeit dokumentiert ihre eigenen Grenzen ehrlicher, als sie
muss – „nichts in der laufenden App geprüft“, „Rust nicht kompiliert“, 13× „offen – manuell“. **Das ist
Senior-Verhalten; die Punktabzüge betreffen die letzte Meile, nicht das Handwerk.**

*Verfasser:/pi-Review, 13.12.2026. Alle Testläufe in `/tmp/pibar-review-sonnet` reproduzierbar
(`npm run check:web`, `cd webapp && npm run check`, `cargo test`, `cargo clippy --all-targets -- -D warnings`).*