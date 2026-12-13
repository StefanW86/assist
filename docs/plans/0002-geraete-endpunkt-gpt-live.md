# Plan 1 – Geräte-Endpunkt in Assist mit GPT Live

Stand: 13.12.2026 · Empfänger: Claude Code auf dem Ubuntu-Server · Repository: `StefanW86/assist` (Entwicklung in `~/dev/assist`)

Dieser Plan ersetzt „Plan 1 – Sprachkette in Assist“. Das Sprachmodell ist GPT Live, so wie es in Assist heute schon eingebunden ist. Eine eigene Kette aus Spracherkennung, Sprachmodell und Sprachausgabe wird vorerst nicht gebaut (siehe Teil E).

## Ziel

Der ReSpeaker XVF3800 in der Küche (ESPHome mit der Komponente `va_pipecat`) spricht direkt im LAN per WebSocket mit Assist. Assist öffnet beim Aktivierungswort eine GPT-Live-Sitzung, reicht den Ton in beide Richtungen durch, führt die Werkzeug-Aufrufe aus und beendet die Sitzung wenige Sekunden nach der letzten Antwort.

Zwei Vorgaben stehen über allem:

1. Sehr kurze Zeit bis zum ersten Ton.
2. Eine GPT-Live-Sitzung ist nie dauerhaft offen. Sie wird nach Sitzungsdauer abgerechnet (Stand 13.12.2026: 0,05 US-Dollar je aktiver Minute, sekundengenau, Backend-Modell und Werkzeuge zusätzlich).

Nicht im Umfang: Pipecat, eigene Spracherkennung, Home Assistant als Vermittler, mehrere Nutzer.

## Architektur

```
ReSpeaker (ESPHome, va_pipecat)
   │  ws://<LAN-IP>:8090/device/ws      direkt im LAN, kein Tunnel, Verbindung bleibt offen (kostenlos)
   ▼
Assist-Server (Hono, Node)
   │  GPT-Live-Sitzung per WebSocket    nur zwischen Aktivierungswort und Gesprächsende
   ▼
OpenAI ──► Delegation ──► Werkzeuge laufen im Assist-Server (MCP-Proxy, HA-Routen)
```

Der Browser-Weg (WebRTC direkt zu OpenAI) bleibt, wie er ist.

## Vor dem Start

- Halte dich an `CLAUDE.md` und den Ablauf im Repository (Spec → Plan → Tasks unter `docs/specs/`, Vitest, Playwright, Deploy per Push auf `main`).
- Prüfe die OpenAI-Doku zu GPT Live neu (Context7 und developers.openai.com), bevor du Code schreibst. Zu klären:
  - WebSocket-Transport für `v1/live/sessions` vom Server aus: Verbindungsaufbau, Ereignisse, Tonformat und Abtastrate in beide Richtungen.
  - Ablauf der Delegation über WebSocket: Der Server muss Function-Calls selbst ausführen und beantworten (heute macht das der Browser, siehe Kommentar in `server/live.ts` und `web/lib/delegation.ts`).
  - Sauberes Beenden (`session.close` → `session.closed`) und welche Ereignisse Sprechbeginn und Sprechende des Nutzers melden.
  - Leerlauf-Einstellungen der Sitzung (Standby, Idle-Timeout) und ob sie für WebSocket gelten. Der günstigere Standby-Tarif ist laut Modellseite nur für WebRTC beschrieben.
- `gpt-live-1` ist abgekündigt (Abschaltung laut Modellseite am 01.06.2027). Stelle den Modellnamen einstellbar und prüfe den Umstieg auf `gpt-live-1.1`.
- Lies im Fork `StefanW86/pipecat-homeassistant` die Referenz für das Geräteprotokoll:
  - `docs/architecture/esphome-satellite.md`
  - `addons/pipecat_assist/app/va_pipecat_protocol.py`
  - `addons/pipecat_assist/app/va_pipecat.py`
  - `components/va_pipecat/va_pipecat.cpp`
- Frag Stefan nach: LAN-IP des Servers und Geräte-Port (Vorschlag 8090).

## Teil A – Geräte-Endpunkt im LAN

### A1 Eigener Port, direkt, ohne Tunnel

- Zweiter HTTP-Server im selben Prozess auf `DEVICE_PORT` (Vorschlag 8090). Er bedient ausschließlich `GET /device/ws` (WebSocket-Upgrade). Alle anderen Pfade antworten mit 404.
- Die App auf Port 8080 bleibt unveröffentlicht und nur über `cloudflared` erreichbar. Grund: Der Login-Schutz vertraut dem Header `CF-Connecting-IP`. Der Geräte-Port darf deshalb keine der vorhandenen Routen ausliefern.
- `docker-compose.yml`: nur diesen Port veröffentlichen, gebunden an die LAN-Adresse: `ports: ["<LAN-IP>:8090:8090"]`.
- Das Gerät verbindet sich per IP-Adresse, nicht per Hostname.

### A2 Anmeldung

- Je Gerät ein Token in den Einstellungen (neuer Abschnitt „Geräte“: Name, Token erzeugen, sperren), verschlüsselt mit `SETTINGS_KEY` wie die MCP-Tokens.
- Übergabe als Query-Parameter `?token=…` (so erwartet es `va_pipecat`). Vergleich zeitkonstant. Falsches Token: vor dem Upgrade ablehnen.
- Die vollständige URL nie loggen.
- `ws://` ohne TLS ist im vertrauenswürdigen LAN akzeptiert. Im README vermerken.

### A3 Protokoll `va-pipecat`, Version 1

Textnachrichten sind kompaktes JSON, Ton sind Binärnachrichten: PCM signed 16 bit little endian, mono, 16 kHz vom Gerät, 24 kHz zum Gerät, in 40-ms-Paketen (1920 Bytes), in Echtzeit getaktet.

Server → Gerät:

- `hello` direkt nach dem Verbindungsaufbau: `protocol`, `version`, `phase`, `audio`, `capabilities` (`barge_in`, `interim_transcripts`, `server_phases`), `follow_up_ms`, `follow_up_open_delay_ms`, `wake_open_delay_ms`, `playback_prebuffer_ms`
- `phase`: `idle`, `listening`, `thinking`, `speaking`, `thanks` mit `turn_id`, optional `follow_up` oder `terminal`
- `transcript`: `role`, `final`, `text_b64`, `turn_id`
- `interrupt`: `reason` (`barge_in` oder `stopped`), `turn_id`
- `error`: `code`, `message_b64`, `recoverable`, `turn_id`

Gerät → Server: `wake` (oder `start`), `interrupt`, `stop` (oder `end`), `flush`, `hello`, `ping`.

Prüfe am C++-Code der Komponente, welche Felder das Gerät wirklich auswertet, und schreibe Tests gegen aufgezeichnete Nachrichten.

### A4 Stabilität

- Die WebSocket-Verbindung zum Gerät bleibt dauerhaft offen. Das kostet nichts. Kosten entstehen nur durch die GPT-Live-Sitzung (Teil B).
- Ping/Pong beantworten. Höchstens eine Verbindung je Geräte-Token, eine neue ersetzt die alte.

## Teil B – GPT-Live-Sitzung je Gespräch

### B1 Lebenszyklus (verbindlich)

| Ereignis | Aktion |
|---|---|
| `wake` vom Gerät | GPT-Live-Sitzung öffnen, Phase `listening`. Ton ab dem Aktivierungswort zwischenspeichern und nachsenden, sobald die Sitzung steht |
| Nutzer spricht | Ton durchreichen |
| Modell antwortet | Phase `speaking`, Ton durchreichen |
| Antwort beendet | Phase `listening` mit `follow_up`, Nachfrage-Fenster startet |
| Nutzer spricht im Fenster | Gespräch läuft in derselben Sitzung weiter |
| Fenster läuft ab | `session.close` senden, auf `session.closed` warten, Phase `idle` |
| `stop` vom Gerät, Verbindungsabbruch, Fehler | Sitzung sofort schließen |

- Nachfrage-Fenster: einstellbar, Startwert 6 Sekunden. `follow_up_ms` im `hello` auf denselben Wert setzen.
- Harte Obergrenze je Sitzung: einstellbar, Startwert 120 Sekunden. Danach wird geschlossen, auch mitten im Gespräch.
- Wächter: Ein Zeitgeber im Server schließt jede Sitzung, die länger als die Obergrenze plus 10 Sekunden lebt, unabhängig vom restlichen Ablauf. Beim Herunterfahren des Servers alle Sitzungen schließen.
- Zwischen zwei Aktivierungen existiert keine Sitzung zu OpenAI. Kein Vorwärmen, kein Standby.
- Abgerechnete Sekunden je Sitzung aus `session.closed` übernehmen und speichern.

### B2 Ton durchreichen

- Abtastraten anpassen, falls GPT Live über WebSocket andere erwartet als 16 kHz rein und 24 kHz raus. Resampling im Server mit kleiner Blockgröße (höchstens 20 ms), ohne Sammeln ganzer Äußerungen.
- Tonpakete sofort weiterreichen, nichts puffern außer dem Vorlauf bis zum Sitzungsaufbau.
- Unterbrechen übernimmt GPT Live (Vollduplex). Meldet das Modell eine Unterbrechung oder sendet das Gerät `interrupt`, dem Gerät sofort `interrupt` schicken, damit es seinen Wiedergabepuffer leert.
- `playback_prebuffer_ms` im `hello` auf 120 setzen (Standard im Fork: 300) und nur erhöhen, wenn der Ton stottert.

### B3 Werkzeuge im Server ausführen

- Sitzungskonfiguration wie bisher über `buildSessionConfig` (Prompt, Delegation, Werkzeuge), mit einem Zusatz für den Küchenbetrieb: sehr kurze Antworten, ein Satz.
- Function-Calls aus der Delegation führt der Server direkt aus: MCP-Werkzeuge über `server/mcp/proxy.ts`, Home Assistant über `server/ha/routes.ts`. Die Logik aus `web/lib/delegation.ts` dafür serverseitig nachbauen und gemeinsam nutzbar machen.
- Bestätigungen: Für MyPantry keine. Den Server in den Einstellungen auf Bestätigung „nie“ stellen. Der Geräte-Weg darf für diesen Modus keine Rückfrage erzeugen.
- Die festen Sicherheitsregeln für Home Assistant (Schlösser, Alarmanlage, Garagentore, `HA_CONFIRM_ENTITIES`) bleiben unverändert. Für den Geräte-Weg das letzte Nutzer-Transkript serverseitig für die Bestätigungsprüfung bereitstellen (heute kommt es über `/api/transcript` vom Browser).
- Werkzeuglisten der MCP-Server beim Verbindungsaufbau des Geräts laden und im Speicher halten, damit der Sitzungsaufbau beim Aktivierungswort nicht darauf wartet.

### B4 Latenz – verbindliche Maßnahmen

- Sitzungsaufbau beim Aktivierungswort ist der Preis für „keine Dauerverbindung“. Ihn klein halten: HTTPS-Verbindung zu OpenAI warm halten (Keep-Alive), Sitzungskonfiguration vorab fertig bauen, Werkzeuglisten aus dem Speicher.
- Der Nutzer darf sofort nach dem Aktivierungswort sprechen (`wake_open_delay_ms` 0). Der Vorlauf wird nachgesendet.
- Keine zusätzlichen Schritte im Tonweg (keine eigene Sprechpausen-Erkennung, kein Umkodieren außer Resampling).

Zielwerte im LAN: Sitzungsaufbau unter 500 ms, erster Ton der Antwort unter 1,5 s nach dem Sprechende ohne Werkzeug. Abweichungen mit Ursache dokumentieren.

## Teil C – Kostenschutz auch im Browser

- Heute bleibt die Browser-Sitzung offen, bis der Nutzer sie beendet. Neu: Leerlauf-Abschaltung. Spricht weder Nutzer noch Assistent für eine einstellbare Zeit (Startwert 20 Sekunden), sendet der Client `session.close`.
- Zusätzlich harte Obergrenze je Sitzung (Startwert 10 Minuten).
- Beim Schließen des Tabs oder Sperren des Telefons die Sitzung schließen (`pagehide`, `visibilitychange`).

## Teil D – Messung und Testansicht

Je Gespräch in `assist.db` speichern (neue Tabelle, letzte 500 Einträge):

- Quelle (Gerät oder Browser), Beginn, Ende, abgerechnete Sekunden, daraus geschätzte Kosten
- Dauer des Sitzungsaufbaus
- je Runde: Sprechende → erster Ton, Werkzeuge mit Name und Dauer
- Grund für das Ende (Fenster abgelaufen, `stop`, Obergrenze, Fehler)

Neue Seite „Test“:

- Liste der letzten Gespräche mit diesen Werten, Transkript und Antwort
- Mittelwert und 95-%-Wert für Sitzungsaufbau und ersten Ton über die letzten 20 Runden
- Summe der Sitzungsminuten und geschätzte Kosten für heute und die letzten 30 Tage
- Gerätestatus: verbunden seit, letzte Aktivierung, offene Sitzung ja oder nein
- Warnung, wenn eine Sitzung über die Obergrenze lief

Keine Tokens oder Geheimnisse loggen.

## Teil E – Später, nur bei Bedarf: eigene Kette

Nicht bauen, nur als Notiz. Falls GPT Live zu teuer oder zu langsam wird:

- Home Assistant hat dafür seit Herbst 2026 ein Vorbild. Die neue Cloud-Spracherkennung (Soniox) transkribiert im Strom und erkennt das Sprechende selbst. Im Kern heißt das `requires_external_vad = False` an der STT-Entität, dazu `async_process_audio_stream_with_progress` für Zwischenergebnisse. Siehe `home-assistant/core` PR 187997 und 189411 sowie die Entwickler-Doku „Speech-to-text entity“.
- Übertragen auf Assist: Spracherkennung mit eigenem Endpunkt-Signal wählen, den Ton ab dem Aktivierungswort streamen, das Sprachmodell beim End-Signal starten. Keine eigene Sprechpausen-Erkennung.

## Konfiguration

Neue Umgebungsvariablen in `.env.example` und README:

```
DEVICE_PORT=8090
DEVICE_BIND=<LAN-IP>
```

In den Einstellungen (Datenbank): Live-Modell, Nachfrage-Fenster, Obergrenze je Sitzung, Leerlauf im Browser, Geräte mit Token.

## Abnahme

- [ ] Typecheck, Unit-Tests und E2E grün (`scripts/check.sh`)
- [ ] Browser-Weg funktioniert wie bisher und schließt die Sitzung bei Leerlauf
- [ ] Protokolltests: `hello`, Phasenfolge, `interrupt`, `stop`, falsches Token
- [ ] Geräte-Port liefert außer `/device/ws` nichts aus, Port 8080 ist weiterhin nicht veröffentlicht
- [ ] Ohne Aktivierung besteht keine Sitzung zu OpenAI (Test: Gerät 30 Minuten verbunden, 0 Sitzungssekunden)
- [ ] Nach einer Antwort endet die Sitzung nach dem Nachfrage-Fenster. Der Wächter greift bei einer künstlich hängenden Sitzung
- [ ] „Setz Milch auf die Einkaufsliste“ landet ohne Rückfrage in MyPantry
- [ ] Testansicht zeigt Sitzungsaufbau, ersten Ton, Sitzungssekunden und Kosten
- [ ] Mit dem ReSpeaker (nach Plan 2): Aktivierungswort → Antwort, Nachfrage ohne Aktivierungswort im Fenster, danach `idle`
