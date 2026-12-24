# Offene technische Schulden

Bewusst aufgeschobene Punkte: was fehlt, warum es aufgeschoben ist und welche Lösung später infrage kommt.
Neueste Einträge oben. Erledigtes wird gestrichen, nicht gelöscht, solange es noch Kontext liefert.

## Architektur-Frage: Wer steuert die Warteschlange?

Seit den LLM-Limits ([`llmGate.ts`](../webapp/src/server/llmGate.ts)) gibt es zwei Orte, die Pi starten: die
Desktop-App (eigenes Pi pro Session, lokal oder per SSH) und den Webapp-Server. Limits und Warteschlangen wirken nur
dort, wo sie laufen.

| Variante | Vorteil | Nachteil |
|---|---|---|
| **A. Alles über die Webapp als Proxy** (Desktop schickt Prompts an den Server statt an Pi) | Eine Warteschlange, ein Limit, mehrere Geräte konsistent, läuft weiter wenn die App zu ist | Desktop braucht immer den Server; Umbau von `pi.rs`/`sessionTab.ts`; Latenz; lokale Sessions ohne Server gehen nicht mehr |
| **B. Desktop holt nur den Slot beim Server** (Prompt läuft weiter lokal, vorher `llm_acquire`, danach `llm_release`) | Limits gelten überall, wenig Umbau; Login/Token gibt es schon (D4) | Ohne Server keine Limits (Fallback nötig); Slot hängt, wenn die App abstürzt (Lease fängt das ab) |
| **C. Jede App arbeitet ihre eigene Warteschlange ab** (Stand jetzt + lokale Queue in der App) | Einfach, keine Abhängigkeit | Zwei Geräte oder Desktop + Webapp sehen sich nicht: doppelte Abarbeitung, Limits greifen nicht übergreifend |

**Entscheidung vorerst:** C. Die Warteschlange wird in der App abgearbeitet, solange sie offen ist. B ist der
naheliegende nächste Schritt, sobald die Limits auch für Desktop-Sessions gelten sollen. A erst, wenn Geräte-übergreifende
Warteschlangen wirklich gebraucht werden.

## Offene Punkte

### 1. Nachrichten einreihen (Warteschlange pro Session) – umgesetzt

- **Wunsch:** Nachrichten in eine Warteschlange schicken, die abgearbeitet wird, sobald die anderen Sessions fertig sind.
- **Heute:** Nur die erste Nachricht einer Session wartet auf einen Slot (Webapp); eine zweite wird mit 409 abgelehnt.
  Am Desktop gibt es keine Warteschlange über Sessions hinweg.
- **Plan:** Liste wartender Nachrichten pro Session in der App; die App arbeitet sie ab, solange sie offen ist. Anzeige
  über dem Eingabefeld wie Pis Queue, einzelne Einträge entfernen/zurückholen, ■ leert alles.

- **Stand Desktop:** umgesetzt in [`sendQueue.ts`](../src/main/sendQueue.ts) (⌥⇧Enter / Menü am Senden-Knopf), nur im
  Speicher des Fensters. **Webapp:** im Server ([`llmGate.ts`](../webapp/src/server/llmGate.ts), „Nachricht einreihen“),
  weitere Nachrichten reihen sich dahinter ein. **Offen:** Speichern über einen Neustart; Desktop und Webapp kennen die
  laufenden Sessions des anderen nicht.

### 2. Zwei Geräte gleichzeitig

- **Problem:** Mit Variante C arbeiten zwei offene Apps (zwei Desktops, Desktop + Handy) ihre Warteschlangen unabhängig
  ab. Dieselbe Session kann doppelt bedient werden, Limits zählen getrennt.
- **Abhilfe heute:** keine. Die Session-Sperre ([`lock.ts`](../webapp/src/server/host/lock.ts)) verhindert nur zwei
  Pi-Prozesse auf derselben Session-Datei, nicht zwei abarbeitende Warteschlangen.
- **Später:** Warteschlange beim Server führen (Variante A) oder ein „Besitzer“ pro Warteschlange (wer sie zuletzt
  angefasst hat, mit Ablauf).

### 3. LLM-Limits gelten nur auf dem Webapp-Server

- Desktop-Sessions und Hintergrund-Läufe (`bg_*`) zählen nicht mit. Wichtig für den Mac mini (llama-swap, eine Anfrage
  zur Zeit): zwei Hintergrund-Läufe umgehen das Limit.
- **Später:** Variante B (`llm_acquire` / `llm_release` für Desktop) und Hintergrund-Läufe über das Gate starten.

### 4. Warteschlange nur im Speicher

- Ein Neustart des Webapp-Servers (Deploy, Container-Neustart) verwirft wartende Prompts ohne Hinweis an den Chat.
- **Später:** wartende Einträge in `DATA_DIR` speichern und beim Start wieder einreihen.

### 5. Slot gilt für den ganzen Turn, nicht für einzelne API-Calls

- PiBar sieht die API-Calls nicht (Pi schickt sie selbst). Während Tools laufen, ist der Slot belegt, obwohl der
  Provider nichts rechnet. Für den Mac mini gewollt (keine Modellwechsel), für Cloud-Provider verschenkt es Durchsatz.
- **Später:** nur bei Bedarf ein HTTP-Proxy vor den Inferenz-APIs, der pro Request zählt.

### 6. Provider-Name als Schlüssel statt Endpoint

- Zwei Hosts mit gleichem Provider-Namen teilen sich ein Limit, zwei Namen für denselben Endpoint nicht. Setzt
  einheitliche Namen in der `models.json` von Pi auf allen Hosts voraus.
- **Später:** `baseUrl` aus der `models.json` jedes Hosts lesen und danach gruppieren.

### 7. Doppelte Hilfsfunktionen für die Limits

- `parseLimit` und `cleanLlmLimits` gibt es in [`llmLimits.ts`](../src/shared/llmLimits.ts) und in
  [`slotGate.ts`](../webapp/src/server/slotGate.ts), weil der Webapp-Server nichts aus `src/shared` importiert. Beide
  sind getestet, müssen aber von Hand gleich gehalten werden.
- **Später:** den Server-Build auf `src/shared` erweitern (Dockerfile kopiert es schon für den Client).

### 8. Branch `feat/new-session-unified` nicht gemerged

- Templates, Presets pro Host und `hostModels` liegen auf dem Branch, nicht in `webapp-rebuild`. Die LLM-Limits bauen
  noch nicht darauf auf (z. B. Limit-Anzeige im Neue-Session-Dialog).
