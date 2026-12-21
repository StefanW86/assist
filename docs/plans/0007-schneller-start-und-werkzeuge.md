# 0007 – Schnellerer Start, schnellere Werkzeug-Antworten, lautere Stimme

- **Status:** Accepted
- **Date:** 2026-12-21

## Intent
Am ReSpeaker „Küche“ dauert es zu lange, bis Assist nach dem Aktivierungswort reagiert, und Antworten mit Werkzeugen oder Suche brauchen zu lange. Dazu ist die Stimme zu leise. Stefan hat den Plan vorgegeben (Teile A–D unten); die Zahlen und Befunde stammen aus der Prod-Mess-DB, der OpenAI-Doku und Messungen gegen die echte API vom 2026-12-21.

## User stories
1. Als Nutzer will ich nach dem Aktivierungswort schneller angesprochen werden, damit ich nicht ins Leere warte.
2. Als Nutzer will ich schnellere Antworten, wenn der Assistent nachschauen oder schalten muss.
3. Als Nutzer will ich bei einer Aufgabe sofort hören, dass der Assistent nachschaut.
4. Als Nutzer will ich die Stimme so laut hören wie die Musik bei gleicher Lautstärke.
5. Als Betreiber will ich je Gespräch eine Zeile mit Zeitstempeln, damit ich Verzögerungen später nachvollziehen kann.

## Goals
- Kürzere Zeit vom Aktivierungswort bis zum ersten Ton von OpenAI.
- Kürzere Zeit von der Frage bis zur Antwort, wenn Werkzeuge nötig sind.
- Messwerte vorher und nachher, mit demselben Messlauf erhoben.

## Non-goals
- Dauerhaft offene GPT-Live-Sitzung, Standby.
- Vorlauf-Ton von vor dem Aktivierungswort (das Gerät sendet erst ab dem Wecken).
- Zwischenspeicher für MCP-Lesezugriffe (MyPantry-Listen).
- Zwischenmeldung nach einigen Sekunden laufender Aufgabe.
- Schnellmodus (`service_tier: "priority"`), `speech_eagerness`, Vorab-Kontext für die Wiki-Regelseite.
- Änderungen an der Firmware-Komponente `va_pipecat` (nur die YAML des Geräts).
- Neue E2E-Tests.

## Anti-goals
- Keine Sitzung ohne Gespräch: Ein vorab geöffneter Socket darf nie von selbst `session.start` senden.
- Kein veralteter Schaltzustand: Zustände von HA-Entitäten kommen immer frisch.
- Ein toter vorab geöffneter Socket darf kein Gespräch scheitern lassen.

## Platforms
- Assist-Server (Node 26, Hono, TypeScript), Geräte-Weg per WebSocket zu GPT Live.
- ReSpeaker XVF3800 „Küche“ (ESPHome 2026.11.3, `docs/esphome/respeaker-assist.yaml`).
- Web-App: nur ein neues Feld in Einstellungen → Live (Desktop und iPhone, dunkel).

## Technology
Bestehender Stack. GPT Live über `wss://api.openai.com/v1/live/sessions` (`session.start` → `session.started`), Delegation an Responses (`delegation.responses`). Kein neues Paket.

## Constraints
- Abrechnung je Sekunde: 0,05 $/min aktiv. Standby (0,02 $/min) gibt es laut Doku nur für WebRTC-Sitzungen (`wake_policy`, `idle_timeout_s`), nicht für den WebSocket-Weg des Geräts.
- GPT Live über WebSocket kennt kein Ereignis für „Antwort fertig“ oder „Nutzer spricht“; es bleibt bei der Pegel-Erkennung.
- Änderungen an der YAML wirken erst nach dem Flashen; am Gerät kann nur Stefan prüfen.

## Ausgangslage (Messwerte)
Prod-Mess-DB, 83 Geräte-Gespräche vom 13. bis 21.12.2026:

| Messwert | p50 | p90 | p95 |
|---|---|---|---|
| Wecken → `session.started` | 1360 ms | 2103 ms | 2178 ms |
| letzter lauter Mikrofon-Ton → erster Ton, ohne Werkzeug | 1385 ms | 2416 ms | 3023 ms |
| dito mit Werkzeug (das ist die Ansage „Ich schaue nach“, nicht die Antwort) | 1873 ms | 2718 ms | 3593 ms |
| `ha_search` (51 Aufrufe) | 507 ms | 1197 ms | 7273 ms |
| MyPantry-Lesezugriffe | 50–210 ms | | etwa 1 s |

Dazu:
- Je Delegation 3 bis 8 Modell-Anfragen mit je 18–20 Tsd. Eingabe-Token (98 % aus dem Prompt-Cache). Die Zeit bis zur Antwort nach den Werkzeugen wird bisher nicht gemessen.
- In Prod ist `gpt-6-sol` als Backend-Modell gespeichert, ohne Vorgabe für das Reasoning.
- Der Hinweis des Nutzers „Die Wiki-Seite ‚00 Regeln‘ liest du immer zu Beginn“ führt in fast jedem Gespräch zu zwei zusätzlichen Modell-Anfragen (`notiz_baum_lesen`, `notiz_lesen`), auch bei „Stoppe die Wiedergabe“.
- Direktmessung gegen OpenAI: WebSocket öffnen 550–650 ms (erster Aufbau 1125 ms), `session.start` → `session.started` 330–680 ms. TLS steht nach 40 ms; langsam ist die Annahme des WebSockets selbst. Ein Socket ohne `session.start` blieb 90 s offen, startete danach in 380 ms, berechnet wurden 0 s. Ein zweites `session.start` auf demselben Socket wird nicht beantwortet.
- Sitzungs-Konfiguration bauen und serialisieren: 0,07 ms bei 47 KB.
- Am Gerät ist „Wake sound“ an. Die YAML spielt erst den Ton (0,95 s), wartet 400 ms und weckt dann Assist: rund 1,4 s, die in den Server-Messwerten fehlen.
- Stimme von GPT Live: laute Abschnitte −23,6 dBFS RMS, Spitze −11,8 dBFS. Radio liegt etwa 10 dB darüber. Lautstärke am Gerät 12 %, „Verstärkung am Gerät“ 100 %, „Output gain“ 0 dB.

## Approaches considered
- **Keep-Alive-Agent für DNS und TLS (Vorgabe im Plan):** verworfen. DNS und TLS kosten zusammen 40 ms; die 600 ms entstehen beim Annehmen des WebSockets.
- **Socket vorab öffnen, ohne Sitzung (gewählt):** spart den ganzen Verbindungsaufbau. Die Doku beschreibt das Verhalten nicht; gemessen: bleibt offen, kostet nichts.
- **Sitzungs-Konfiguration vorberechnen:** verworfen, 0,07 ms. Die Werkzeugliste der MCP-Server wird schon heute vorab geladen.
- **Standby:** nicht möglich (nur WebRTC).
- **Ton vor dem Wecken puffern:** verworfen. Der Server puffert schon ab dem Wecken (10 s) und schickt den Ton nach `session.started` nach; davor sendet das Gerät nichts.
- **Wecken vor dem Aktivierungston (gewählt)** gegen neue Firmware-Aktion „nur wecken“: Die YAML-Änderung genügt. Eine eigene Aktion würde die Begrüßung abschneiden, sobald das Mikrofon öffnet (`start_session` unterbricht laufende Ausgabe).
- **Zwischenspeicher für HA-Entitäten:** zunächst gewählt (Liste je Domain 10 min, Zustände frisch), nach der Messung verworfen und zurückgebaut: Suche mit Domain 352 ms, Zwischenspeicher kalt ≈ 830 ms, warm für eine ganze Domain 480 ms. Langsam ist nur die Suche ohne Domain (3–5 s).
- **Zwischenspeicher für MCP-Lesezugriffe:** verworfen. Die Aufrufe dauern 50–210 ms; teuer sind die Modell-Anfragen dazwischen. Änderungen in der MyPantry-App würden nicht bemerkt.
- **Zwischenmeldung per `session.commentary.append`:** verworfen. Im Versuch bestätigte die API das Ereignis, sprach aber nichts. Die automatische Ansage zu Beginn gibt es schon.
- **Stimme lauter über den gespeicherten Regler:** verworfen, der Wert 100 % ist in Prod gespeichert und bliebe. Gewählt: feste Grundverstärkung, der Regler wirkt zusätzlich.

## Decisions
**Teil A – Messen**
1. Je Gespräch am Gerät eine JSON-Zeile in `DATA_DIR/conversations.log`, ohne Gesprächstexte. Zeiten in ms ab dem Wecken: Socket offen, `session.started`, erster Ton an OpenAI, erster lauter Ton von OpenAI. Je Runde: Ansage, Antwort, Dauer jeder Modell-Anfrage, Werkzeuge mit Start und Dauer, Token. Dazu Sprachpegel der Ausgabe.
2. Die Datei wird bei 5 MB einmal umbenannt (`.1`), ältere Daten entfallen.
3. Ein Messlauf (`scripts/bench.ts`) spielt Gespräche gegen die echte API ab: Aufbau mit Begrüßung und drei gesprochene Fragen (Uhrzeit: Delegation ohne Werkzeug, Licht: HA-Werkzeug, Wetter: Web-Suche). Werkzeuge dabei nur lesend. Er liefert die Zahlen für „vorher“ und „nachher“.
4. Erst messen, dann optimieren: Die Baseline entsteht, bevor Teil B bis D umgesetzt werden.

**Teil B – Verbindungsaufbau**
5. Solange ein Gerät verbunden ist, hält der Server genau einen verbundenen Socket zu GPT Live bereit, ohne `session.start`. Beim Wecken nimmt das Gespräch ihn und der Server öffnet den nächsten.
6. Der bereitgehaltene Socket wird nach 4 min ersetzt und nach einem Abbruch mit wachsendem Abstand neu geöffnet. Kommt auf ihm binnen 2 s kein `session.started`, läuft das Gespräch über eine frische Verbindung weiter.
7. Abschaltbar mit `LIVE_WARM=0`.
8. YAML: `va_pipecat.start` kommt vor dem Aktivierungston; die Wartezeit nach dem Ton entfällt. Das Mikrofon ist damit schon während des Tons offen.
9. Ende ohne Sprache bleibt wie heute: Nachfrage-Fenster plus 1,5 s, ohne Äußerung stumm. Ein Test belegt, dass danach keine Sitzung offen ist.

**Teil C – Werkzeuge und Suche**
10. Neue Einstellung „Reasoning des Backends“ (aus, niedrig, mittel, hoch), Standard niedrig. Sie gilt für beide Backend-Modelle.
11. `parallel_tool_calls: true`; der Backend-Prompt verlangt, unabhängige Werkzeuge im selben Schritt aufzurufen.
12. Der Sprach-Prompt folgt der Doku: Für `gpt-live-1.1` und `gpt-live-1.2` heißt es „Delegiere an das Backend“, nur für `gpt-live-1` bleibt `<|SpawnThinking|>`. Dazu die Regel, beim Delegieren zuerst einen kurzen Satz zu sagen.
13. ~~`ha_search` mit Domain nutzt eine zwischengespeicherte Entitätenliste und holt die Zustände frisch.~~ Nach der Messung zurückgenommen (kein Gewinn, siehe Approaches).
14. Empfehlung zum Backend-Modell nach dem Messlauf. Die Doku nennt `gpt-6-luna` als Start und `gpt-6-sol` für komplexere Aufgaben.

**Teil D – Lautstärke**
15. Die Stimme bekommt am Gerät eine feste Grundverstärkung von 3,0 (+9,5 dB) vor dem weichen Begrenzer. „Verstärkung am Gerät“ wirkt zusätzlich, 100 % ist der neue Normalwert.

**Abnahme**
16. Messwerte vorher und nachher stehen im PR. Nach dem Merge flasht Stefan die YAML und prüft am Gerät.

## Glossary
- **Bereitschafts-Socket:** verbundener WebSocket zu GPT Live ohne `session.start`; keine Sitzung, keine Kosten.
- **Ansage:** kurzer Satz von GPT Live zu Beginn einer Delegation („Ich schaue nach“).
- **Antwortzeit:** vom letzten lauten Mikrofon-Ton bis zum ersten lauten Ton nach dem Ende der Delegation.
- **Messlauf:** `scripts/bench.ts`, abgespielte Gespräche gegen die echte API.

## Left to the builder
- Empfehlung für das OpenAI-Modell (Entscheidung 14).
