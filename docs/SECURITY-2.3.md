# PiBar 2.3.0 – Mac-Teststand und Freigabeprüfung

## Was sich beim Update ändert

- Vorher `DATA_DIR` sichern. **Alle Nicht-Admins verlieren den bisherigen Hostzugriff**, auch bei alten `hostIds`, offenen Desktop-Tokens oder vorhandener Organisation. Keine automatische Übernahme von Sessions, Gruppen, Projekten oder Metadaten. Das Admin-Konto bleibt der Zugang zur bisherigen Oberfläche und zum Desktop. Die lokale Desktop-App selbst ist **keine** eingeschränkte Benutzerumgebung.
- Lokale Webapp-Identität = stabile UUID, Passwort und Rolle. Optionales Mapping auf Login/UID eines Linux-Kontos, kein OS-Login im Browser. Chatto, externe Identitätsprovider und automatisches Zusammenführen sind nicht aktiv. Die UUID kann später Schlüssel eines separaten Mappings sein.
- Eine geschützte Session ist ein **neuer** öffentlicher Pi-Chat mit eigener ID. Keine Freigabe einer bestehenden SSH-JSONL: deren Historie, Systemtexte, Tools und Dateirechte dürfen nie implizit mitkommen. Ein Einzelchat hat ein Mitglied, ein gemeinsamer Chat mehrere. Auch der Admin muss zum Mitschreiben explizit Mitglied sein. Alle Mitglieder sehen den ganzen bisherigen Chattext. Vor dem Hinzufügen weiterer Mitglieder auf sensible Inhalte prüfen, im Zweifel neuen Chat anlegen.
- Nur der Server entscheidet: Schnittmenge der Modelle und Tools, logisches UND für Voice, Anhänge und MCP, KI `off` vor `mention` vor `always`. Das gilt für **Raum und alle Mitglieder** bei jeder Anfrage, auch beim Senden als Admin. Standard pro Identität und neuem Raum: Prod, keine Tools, kein MCP, Voice oder Anhang, KI immer. Ohne Mitgliedschaft: nichts. Leere Modellmenge erlaubt keine KI. `@pi` als eigenes Wort im Nachrichtentext löst im Erwähnungsmodus die KI aus. KI aus: reiner Chat. Kein Fallback auf andere Modelle.

## Lokaler Start auf macOS

Voraussetzungen: Node 22.23 oder kompatibel, npm, zum Desktop-Bauen zusätzlich die [Tauri-Voraussetzungen](https://v2.tauri.app/start/prerequisites/), Rust gemäß `rust-toolchain.toml`, Pi auf dem Testhost. Mit einem getrennten macOS-Testkonto ohne produktive Daten arbeiten. Webserver nie als root starten. Kein `DEV_LOCAL_HOME`, keine Admin-Schlüssel, SSH-Mounts oder privaten Pi-Profile für den Test erforderlich.

```sh
# Im Repository, Branch V-2.3.0
npm ci
npm run check
# Desktop zum Testen (separates Terminal)
npm run dev:app
# alternativ: npm run app:build
```

Für die Webapp in einem weiteren Terminal:

```sh
cd webapp
npm ci
npm run check
export DATA_DIR="$(mktemp -d)"
export PIBAR_BIND=127.0.0.1 PORT=8787
# Absoluter Pfad zur vertrauenswürdigen Pi-SDK-Installation, NICHT zum CLI-Wrapper:
export PIBAR_ROOM_SDK=/absolute/path/to/node_modules/@earendil-works/pi-coding-agent/dist/index.js
export PIBAR_ROOM_URL=http://127.0.0.1:8080/v1
export PIBAR_DEV_MODEL=code3-vt
# Optional: zusätzliche Tests mit installiertem SDK, CLI daneben, nur Loopback und Dummies
PIBAR_TEST_SDK="$PIBAR_ROOM_SDK" npm test
npm start
```

- Beispiel-URL durch die eigene **dedizierte** OpenAI-kompatible Modellbasis ersetzen (inkl. `/v1`, ohne `/chat/completions`, Query, Credentials oder abschließenden Slash). Der Dienst muss Streaming, `code-vt` und ggf. das konfigurierte Dev-Modell anbieten. Vorab am Modellserver prüfen, dass unbekannte IDs abgelehnt und nicht ersetzt werden. Pi-SDK 1.5.2 wurde getestet; SDK und Abhängigkeiten separat installieren, bei Docker auch im Container für den Service-User verfügbar machen. Nicht den privaten Pi-Konfigurationsordner mounten. Ohne SDK/Modell ist `KI aus` testbar, KI-Aufrufe scheitern mit 503, statt auf den Admin-Prozess auszuweichen.
- Prod ist `code-vt`, Dev standardmäßig `code3-vt`. `PIBAR_DEV_MODEL` gilt zur Laufzeit für die Webapp, `VITE_PIBAR_DEV_MODEL` vor dem Desktop-Build für dessen Beschriftung. QS bleibt sichtbar unbelegt und nicht auswählbar. Im normalen Admin-Desktop bleiben die bisherigen Hostmodelle verfügbar. Labels ändern keine RPC-IDs.
- Optional `PIBAR_ROOM_STT` auf einen **separaten** lokalen OpenAI-kompatiblen Transkriptionsendpunkt setzen. Mikrofon erfordert HTTPS oder localhost. Textanhang: eine lokale Textdatei bis 32 KB, kein Dateibrowser auf dem Host. `clock` gibt UTC aus. Für `lookup` sind Tool **und** MCP nötig sowie `PIBAR_ROOM_LOOKUP` als JSON-Objekt mit der UUID des jeweiligen Absenders als Schlüssel und eigener URL. Nur stateless JSON-HTTP-MCP mit lesendem `lookup({query})`, keine Discovery, SSE, Tokens oder beliebigen Methoden. Serverbetreiber prüft und isoliert diese Dienste. Ohne Konfiguration bleiben sie aus. Keine Übernahme der Admin-Voice- oder MCP-Konfiguration.
- Bootstrap-Passwort aus dem einmaligen Log nur lokal verwenden. `http://127.0.0.1:8787` öffnen. Für Admin und Gast getrennte Browserprofile verwenden; keine Cookies, lokalen Desktopdaten oder Push-Abos teilen. Bei Netzwerkbetrieb TLS, `COOKIE_SECURE=always`, Proxy- und Firewallregeln einrichten. Nicht mit administrativen Browserprofilen an Gäste übergeben.

## Freigabe und manuelle Prüfung

1. Admin → Mehr → Benutzer: synthetisches Konto mit Rolle **Benutzer** anlegen. Im zweiten Browserprofil anmelden. Erwartung: keine Sessions. Auch `#/admin/users`, `#/files` und Neuladen zeigen nur die geschützte Ansicht. Keine Hostliste, Einstellungen, Projekte, Tool-/MCP-Ansichten oder Desktop-Tokens.
2. Admin → Benutzer → Geschützte Sessions: unter **Rechte** fürs Konto Prod allein, alle Zusatzfunktionen aus. **Neue Session** mit genau diesem Konto als Mitglied anlegen (Einzelchat); zur gemeinsamen Nutzung Admin hinzufügen und speichern. Weitere Session nur für Admin anlegen. Gast neu laden: genau eine Session, `Öffentlich`, `Prod (code-vt)` und kein Voice-/Dateiknopf. Admin öffnet dieselbe Session über Mehr → Geschützte Sessions. Beide senden Testtext, Gast sieht weder fremde Namen noch Pfade. Änderungen des Chats erscheinen spätestens beim nächsten Abruf (4 s bei sichtbarer Seite). Gasttext `/mode private` ist normaler Text.
3. Gastprofil, Entwicklerwerkzeuge: `GET /api/hosts` → `[]`, `GET /api/rooms` nur explizite Grants, `GET /api/rooms/<fremde UUID>` → 404. `POST /api/cmd/pi_send`, Suche, Hintergrundläufe und Dateien → 403; `/ws` kein Upgrade. `POST /api/rooms/<eigene UUID>/send` mit JSON `{"text":"test","model":"dev"}` → 403, ebenso QS. Unbekannte Steuerfelder wie `tools` → 400. Im Modellserver-Log nur den gewählten Modellnamen und die erlaubten Toolnamen prüfen, keine echten Inhalte protokollieren.
4. Admin darf im gemeinsamen Raum ebenfalls kein Dev verwenden, solange der Gast nur Prod hat. Dev, Voice, Textanhang oder Tools nacheinander bei **allen** Mitgliedern und Raum erlauben und prüfen; anschließend wieder einschränken. `Nur bei @pi` und `KI aus` prüfen. Gast entfernen: neue Anfragen sofort abgelehnt, laufende Antwort wird nicht gespeichert. Nach Neuladen ist die Session weg. Server mit demselben `DATA_DIR` neu starten und Rechte erneut prüfen.
5. Desktop und normale Admin-Webapp: **Subsession-Erweiterung auf dem Testhost erneut installieren** und bestehende Prozesse neu starten. `mode-guard` muss `/mode`, `/strip`, `/keep` und den Status `mode-guard` unterstützen. Öffentlich wählen, z. B. `/strip docs`, `/keep skills`. Mit synthetischem Testprojekt eine Subsession starten. Am lokalen Modell-Dummy die Abschnitte des ersten Requests vergleichen: gleicher Strip-Satz, kein privater Projektkontext. Header `pibarContext` der erzeugten JSONL kontrollieren. Auch private Eltern, leere Liste, parallel, Kette, manuellen Unteragenten und Hintergrundstart testen. Ohne Statusbestätigung im RPC-Kind darf die Aufgabe nicht gesendet werden. `public` im normalen Admin-Pi reduziert Kontext, ersetzt **keine** Tool-Sandbox.
6. Hänger-Repro: Elternsession A mit länger laufendem Kind links, in unabhängiger Session B längeren Text tippen, dann in A, dann mit geöffnetem Kind wieder in B; mit identischem und mit getrenntem Modell wiederholen. In WebView-Performance/Netzwerk Eingabe-Latenz, lange Tasks und `list_sessions` zählen. Die laufende Zeile öffnet das Kind direkt; kein zyklisches Neuladen der Hostliste aus dem Rendering, höchstens einmal Pfadübernahme bei neuer Elternsession. Normale Aktualisierung am Ende und Gerätesync bleiben. Verdeckte Kind-Tabs laden nicht weiter alle zwei Sekunden ihr komplettes Protokoll. Wenn nur die Modellantwort stockt: Serverwarteschlange, GPU/CPU und Parallelität vergleichen, parallele Subsessions testweise auf 1 setzen. Ein Modellengpass ist hier weder nachgewiesen noch durch die UI-Änderung behoben.

## Linux-Konto – nur separate Administration

`scripts/provision-local-user.sh pibar_sample 58901` ist eine **Trockenübung**. Erst nach Freigabe direkt auf dem vorgesehenen Linux-Agenten als Administrator mit `--apply` ausführen, nicht im Webserver oder im Container. Vorher Reservierung des Namens und der UID prüfen. Das Skript verweigert vorhandene Benutzer, UID, Gruppe oder Home, erstellt eine private Gruppe, gesperrtes Passwort, `nologin`, Home und `files/` mit Modus 0700. Anschließend UID, Gruppe und Verzeichnisrechte auf dem Host prüfen und Login/UID in den Kontorechten eintragen. Das Mapping ist deklarativ: kein sudo, kein UID-Wechsel, kein automatisches Provisionieren und keine Freigabe dieses Verzeichnisses im Web. Löschen in PiBar entfernt kein Systemkonto.

## Grenzen und Teststand

- Geschützte Chats verwenden pro KI-Turn einen frischen Pi-SDK-Prozess mit leerem HOME, festem öffentlichen Prompt, isoliertem Arbeitsverzeichnis, minimaler Umgebung und geprüfter Tool-Allowlist. Dieselbe Session-ID und höchstens die letzten 40 öffentlichen Zeilen werden wiederhergestellt, keine internen Tool- oder Denkprotokolle. Kein Wechsel in private Desktop-Sessions, keine Subsessions in dieser Ansicht. Der Worker läuft unter der unprivilegierten Service-UID, **nicht** in einer OS-Sandbox pro Nutzer. SDK und Endpunkte sind Vertrauensgrenzen.
- Einzelinstanz mit Klartext-JSON unter `DATA_DIR` (Zugriff auf den Dienstnutzer beschränken, Backups schützen). Maximal 2 Mio. Zeichen pro Chat, ein laufender Vorgang pro Session und drei insgesamt, kein Streaming an den Browser. Bei Rechteänderungen werden laufende geschützte Vorgänge abgebrochen; bereits gesendete Inhalte oder bereits beim Modell eingegangene Anfragen lassen sich nicht zurückholen. Löschen der Session entfernt deren Datei, nicht Backups. Persönliche Informationen nicht in Testdaten eintragen.
- Unter Linux geprüft: automatisierte Rechte-/Negativtests, realer SDK-Aufruf gegen Loopback-Modell-Dummy, Pi-RPC mit Test-Guard ohne Modellauftrag, 50 simulierte Renderzyklen, Browser-Smoke mit temporären Testdaten (direkter Admin-Hash als Gast, eine Session, Prod, Senden/Antwort, Freigabe entziehen), Provisionierung nur im Dry-run. **Offen:** echte macOS-App/Hardware und lokale Modellinstanz, reale Voice-/MCP-Dienste, Linux-Provisionierung und Ende-zu-Ende-Messung der Eingabeflüssigkeit.
