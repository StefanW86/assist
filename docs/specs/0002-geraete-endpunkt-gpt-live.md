# 0002 – Spec: Geräte-Endpunkt mit GPT Live

- **Status:** In Progress · **Datum:** 2026-12-13
- **Quelle:** [Plan 0002](../plans/0002-geraete-endpunkt-gpt-live.md) · **Fortschritt:** [tasks.json](0002-geraete-endpunkt-gpt-live.tasks.json)
- **Größe:** groß (11 Aufgaben, 4 Schichten, ≈ 1800 Zeilen, externe Integration OpenAI Live per WebSocket und Geräteprotokoll) → Orchestrator + Subagenten
- **Umsetzung:** Skill `stefan:implement`, Branch `feature/0002-geraete-endpunkt-gpt-live` von `main`, Repo `~/dev/assist`
- **Vorab vom Nutzer:**
  - Vor dem Merge in `~/assist/.env`: `DEVICE_PORT=8091`, `DEVICE_BIND=192.168.178.222`.
  - Zur Abnahme: in den Einstellungen MyPantry auf Bestätigung „nie“ stellen; Gerät „Küche“ anlegen (Token für Spec 0003).
  - T03 nutzt für einen optionalen Test gegen die echte API den Key aus `.env.preview` (wenige Cent).

## 1. Umfang
Ein ESPHome-Gerät (`va_pipecat`) spricht im LAN per WebSocket mit Assist. Assist öffnet je Gespräch eine GPT-Live-Sitzung per WebSocket, reicht Ton durch, führt Werkzeuge selbst aus und schließt die Sitzung nach dem Nachfrage-Fenster. Dazu Kostenschutz im Browser, Messung je Gespräch und eine Testseite.

**Nicht im Umfang:** Pipecat, eigene Spracherkennung/Kette (Plan Teil E), Home Assistant als Vermittler, mehrere Nutzer, TLS auf dem Geräte-Port, Transkripte ans Gerät, Vorwärmen/Standby.

**Bewusst akzeptierte Risiken:** `ws://` ohne TLS und Token in der URL im vertrauten LAN. Bestätigungs-Speicher (`ConfirmationStore`) ist für Browser und Gerät derselbe (ein Nutzer). Kosten sind eine Schätzung aus `usage.seconds`.

## 2. Stack, Plattformen, Struktur
- **Bestand:** Node 26 (Type-Stripping), Hono 4, React 19, Vite 8, Tailwind 4, shadcn/ui, `node:sqlite`, Vitest 5, Playwright 1.65.1 (Browser per Docker).
- **Neu:** `ws` 8.23 (+ `@types/ws`) für den Geräte-Server und Test-Fixtures. Zu OpenAI das eingebaute `WebSocket` von Node.
- **Plattformen/Test-Geräte:** wie `CLAUDE.md` (`desktop`, `iphone`, nur Dunkel). Geräte-Weg ohne Oberfläche: Tests mit Fake-Gerät (WebSocket-Client) und Fake-Live-Server.
- Befehle: siehe `CLAUDE.md`. Neu für E2E: `E2E_DEVICE_PORT` (Standard 3220, je Gerät +0/+1), `E2E_LIVE_PORT` (Standard 3214).

Neue Dateien:
```
server/delegation.ts          (aus web/lib/delegation.ts verschoben, von Web und Server genutzt)
server/tools.ts               Werkzeuge ohne HTTP aufrufbar
server/live-ws.ts             GPT-Live-Sitzung per WebSocket
server/device/                protocol.ts, server.ts, audio.ts, conversation.ts, watchdog.ts
server/measure/               store.ts (Gespräche), routes.ts (/api/test, /api/conversations)
web/components/test/          TestScreen.tsx …
web/components/settings/      LiveForm.tsx, DeviceList.tsx
web/lib/sessionGuard.ts       Leerlauf/Obergrenze im Browser
e2e/fixtures/                 live-server.ts (Fake GPT Live), fake-device.ts, fake-rtc.ts
```

## 3. Datenmodell (`assist.db`, nur hinzufügend)
```sql
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  token_enc TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL CHECK (source IN ('device','browser')),
  device_name TEXT, started_at TEXT NOT NULL, ended_at TEXT NOT NULL,
  billed_seconds INTEGER, wall_seconds INTEGER NOT NULL, setup_ms INTEGER,
  end_reason TEXT NOT NULL, over_limit INTEGER NOT NULL DEFAULT 0, rounds TEXT NOT NULL);
```
- `rounds`: JSON `[{user, assistant, firstAudioMs|null, tools:[{name, ms}]}]`. Nach jedem Einfügen bleiben nur die 500 neuesten Zeilen.
- `end_reason`: `follow_up_expired` | `stop` | `limit` | `watchdog` | `error` | `disconnect` | `shutdown` | `user` | `idle` | `hidden`.
- `settings`-Schlüssel (Standard, Grenzen): `live_model` (`gpt-live-1.1`; erlaubt `gpt-live-1`, `gpt-live-1.1`), `follow_up_s` (6; 2–30), `session_max_s` (120; 30–600), `browser_idle_s` (20; 5–300).
- Kosten: `(billed_seconds ?? wall_seconds) × 0,05 $ / 60`, Satz als eine Konstante.

## 4. Schnittstellen
**HTTP (Port 8080, alle hinter Login):**
- `GET /api/settings` zusätzlich `live: {model, followUpS, sessionMaxS, browserIdleS}`, `devices: [{id, name, enabled, createdAt}]`, `deviceEndpoint: "ws://<DEVICE_BIND>:<DEVICE_PORT>/device/ws" | null`.
- `PUT /api/settings/live` → 204 | 400 `{errors}`.
- `POST /api/settings/devices {name}` → 201 `{device, token}` · `POST …/devices/:id/token` → `{token}` · `PUT …/devices/:id {name, enabled}` · `DELETE …/devices/:id`. Das Token erscheint nur in diesen beiden Antworten.
- `POST /api/session` Antwort zusätzlich `limits: {idleS, maxS: 600}`.
- `POST /api/conversations` (Bericht des Browsers) → 204 | 400.
- `GET /api/test` → `{conversations (neueste 100), stats: {setupMs: {mean, p95}, firstAudioMs: {mean, p95}, today: {seconds, usd}, days30: {seconds, usd}}, devices: [{id, name, connectedSince|null, lastWakeAt|null, sessionOpen}]}`.

**Geräte-Port (`DEVICE_PORT`, nur gesetzt aktiv):** ausschließlich `GET /device/ws?token=…` (Upgrade), alles andere 404, falsches Token 401 vor dem Upgrade.

**Geräteprotokoll `va-pipecat` v1** (belegt am Fork `StefanW86/pipecat-homeassistant@c4e2db5`, `components/va_pipecat/va_pipecat.cpp`): Das Gerät sucht Teilstrings, JSON daher kompakt (`JSON.stringify`). Es sendet nur `{"type":"wake"}`, `{"type":"interrupt"}`, `{"type":"stop"}`, `{"type":"flush"}` und WebSocket-Pings; `turn_id`, `capabilities`, `audio` liest es nicht. Ton binär, PCM s16le mono: vom Gerät 16 kHz (≤ 1280 Byte), zum Gerät 24 kHz. Nach `wake` erwartet es binnen 7 s eine Phase. Nach dem letzten Ton braucht es `listening`+`follow_up:true`, sonst bleibt es in `speaking`.

**GPT Live per WebSocket** (belegt per Spike am 13.12.2026, 9 Sitzungen):
- `wss://api.openai.com/v1/live/sessions`, Header `Authorization`, erstes Event `session.start {session}`, dann `session.started`. Eingebautes `WebSocket` mit `headers` funktioniert.
- `audio.format {type:"audio/pcm", rate: 16000|24000}` gilt für beide Richtungen; getrennte Raten gibt es nicht. Ton rein nur als `session.input_audio.append {audio: base64}`; binäre Frames werden still ignoriert.
- `session.output_audio.delta` läuft ab `session.started` dauerhaft in Echtzeit (100-ms-Pakete), auch als Stille. Es gibt **kein** Ereignis für Sprechbeginn, Sprechende, Antwortende oder Unterbrechung.
- Delegation wie im Browser (`session.delegation.created`, `response.event`, `response.item.create`, `response.create`).
- `session.close` → `session.closed {reason, usage: {seconds}}` nach 0,5–0,8 s; `usage.seconds` kann 0 sein. Der Server schließt den Socket danach nicht selbst.
- Sitzungsaufbau 0,85–1,6 s; eine zweite Verbindung ist nicht schneller. Fehler: `error`-Event, danach Abbruch mit Code 1006; falscher Key ist nur als 1006 sichtbar.
- `gpt-live-1.1` nimmt dieselbe Konfiguration an.

## 5. Anforderungen
**Geräte-Endpunkt**
- **REQ-01** Der Geräte-Port liefert nur `/device/ws` aus; jede Route der App (auch `/api/me`, `/`) antwortet dort mit 404. Port 8080 bleibt unveröffentlicht.
- **REQ-02** Ein Gerät meldet sich mit `?token=`. Fehlendes, falsches oder gesperrtes Token: 401 vor dem Upgrade, Vergleich zeitkonstant. URL und Token erscheinen nie im Log.
- **REQ-03** Geräte lassen sich in den Einstellungen anlegen, umbenennen, sperren, löschen; Token neu erzeugen. Tokens liegen verschlüsselt (`SETTINGS_KEY`) und werden nur direkt nach dem Erzeugen angezeigt.
- **REQ-04** Sperren, Löschen und Token-Erneuern trennen die bestehende Verbindung des Geräts (und schließen dessen Sitzung).
- **REQ-05** Je Gerät höchstens eine Verbindung; eine neue ersetzt die alte. Pings werden beantwortet. Die Verbindung bleibt ohne Sitzung beliebig lange offen.
- **REQ-06** Nach dem Verbinden sendet der Server `hello` (`protocol` `va-pipecat`, `version` 1, `follow_up_ms` = Einstellung, `follow_up_open_delay_ms` 80, `wake_open_delay_ms` 0, `playback_prebuffer_ms` 120).

**Sitzung je Gespräch**
- **REQ-07** Ohne `wake` besteht keine Verbindung zu OpenAI. `wake` sendet sofort Phase `listening` und öffnet eine Sitzung; läuft schon eine, wird sie weiterverwendet.
- **REQ-08** Ton ab `wake` wird bis `session.started` zwischengespeichert und danach in Reihenfolge gesendet. Ton ohne Gespräch wird verworfen.
- **REQ-09** Mikrofon-Ton wird von 16 auf 24 kHz umgerechnet (Paket für Paket) und sofort weitergereicht; Ausgabe-Ton geht unverändert ans Gerät.
- **REQ-10** Laute Ausgabe (RMS über Schwelle) startet Phase `speaking` und wird weitergereicht; Stille außerhalb einer Antwort wird nicht ans Gerät gesendet. Nach 600 ms Stille gilt die Antwort als beendet: Phase `listening` mit `follow_up:true`, oder `thinking`, solange eine Delegation läuft. `session.delegation.created` setzt `thinking`.
- **REQ-11** Leerlauf-Zeitgeber = Nachfrage-Fenster + 1,5 s. Er startet bei `wake`, Antwortende und jedem Nutzer-Transkript und ruht während `speaking` und Delegation. Läuft er ab oder sendet das Gerät `flush`: `session.close`, auf `session.closed` warten (höchstens 2 s), Phase `idle`, Grund `follow_up_expired`.
- **REQ-12** Spricht der Nutzer im Fenster (Nutzer-Transkript), geht es in derselben Sitzung weiter: Phase `listening`.
- **REQ-13** Nutzer-Transkript während `speaking` oder `interrupt` vom Gerät: dem Gerät `interrupt` (`barge_in`) senden und Ausgabe verwerfen, bis 600 ms Stille waren.
- **REQ-14** `stop` vom Gerät, Verbindungsabbruch und Sitzungsfehler schließen die Sitzung sofort. Scheitert der Aufbau (Fehler oder 5 s ohne `session.started`): `error` (`session_failed`) ans Gerät, Phase `idle`.
- **REQ-15** Obergrenze je Sitzung (Einstellung): danach wird geschlossen, auch mitten in der Antwort (`interrupt` `stopped`, Grund `limit`).
- **REQ-16** Wächter: Unabhängig vom Ablauf wird jede Sitzung, die länger als Obergrenze + 10 s lebt, hart geschlossen (Grund `watchdog`, `over_limit`). Beim Herunterfahren (SIGTERM/SIGINT) werden alle Sitzungen geschlossen.
- **REQ-17** Endet die Sitzung von OpenAI aus (`session.closed` unverlangt, Socket-Abbruch), geht das Gerät auf `idle`; der Grund wird als `error` gespeichert.

**Werkzeuge**
- **REQ-18** Die Sitzung nutzt `buildSessionConfig` mit Modell aus den Einstellungen, `audio.format` 24 kHz und einem Küchen-Zusatz (Antwort in einem kurzen Satz).
- **REQ-19** Function-Calls und MCP-Freigaben beantwortet der Server selbst mit denselben Regeln wie die HTTP-Routen (HA-Werkzeuge, Proxy-MCP, Freigaben für Direkt-Server).
- **REQ-20** Die festen HA-Bestätigungsregeln gelten unverändert. Abgeschlossene Nutzer-Äußerungen des Geräts gehen an den `ConfirmationStore`, bevor ein Werkzeug oder eine Freigabe geprüft wird.
- **REQ-21** Ein Proxy-Server mit Bestätigung „nie“ führt Schreibaufrufe über das Gerät ohne Rückfrage aus.
- **REQ-22** Werkzeuglisten werden beim Verbinden des Geräts und nach jedem Gesprächsende geladen; `wake` wartet nicht auf MCP-Server.

**Browser**
- **REQ-23** Spricht weder Nutzer noch Assistent und läuft keine Delegation für `browser_idle_s`, schließt der Browser die Sitzung mit `session.close` und zeigt „Gespräch wegen Inaktivität beendet“. Die bisherige 5-Minuten-Regel entfällt.
- **REQ-24** Nach 10 Minuten wird die Sitzung geschlossen („Gespräch nach 10 Minuten beendet“).
- **REQ-25** `pagehide` und `visibilitychange` auf verborgen schließen die Sitzung.
- **REQ-26** Der Browser-Weg nutzt das Modell aus den Einstellungen und funktioniert sonst wie bisher.

**Messung und Testseite**
- **REQ-27** Jedes Gespräch (Gerät und Browser) wird mit den Feldern aus Abschnitt 3 gespeichert; nur die letzten 500 bleiben. Keine Tokens oder Geheimnisse in Daten und Logs.
- **REQ-28** Gerät: `setup_ms` = `wake` bis `session.started`; je Runde `firstAudioMs` = letztes lautes Mikrofon-Paket bis erstes lautes Ausgabe-Paket (Schätzung), Werkzeuge mit Name und Dauer. Browser: `setup_ms` = Klick bis `session.started`, `firstAudioMs` leer.
- **REQ-29** `billed_seconds` stammt aus `session.closed`; fehlt es (harte Schließung, Tab zu), bleibt es leer und die Kosten rechnen mit der Wanduhr.
- **REQ-30** Die Seite „Test“ zeigt: Gerätestatus (verbunden seit, letzte Aktivierung, Sitzung offen), Mittelwert und 95-%-Wert für Sitzungsaufbau und ersten Ton über die letzten 20 Runden, Sitzungsminuten und Kosten für heute und 30 Tage, eine Warnung bei Gesprächen über der Obergrenze und die Gesprächsliste mit Quelle, Dauer, Kosten, Endgrund sowie aufklappbar Transkript, Antwort und Werkzeugen.
- **REQ-31** Einstellungen: Abschnitt „Sprachsitzung“ (Modell, Nachfrage-Fenster, Obergrenze, Leerlauf im Browser) mit Prüfung der Grenzen.

**Betrieb**
- **REQ-32** `docker-compose.yml` veröffentlicht nur `${DEVICE_BIND}:${DEVICE_PORT}`; `.env.example` und README beschreiben beide Variablen, `ws://` ohne TLS und die Geräte-URL.

## 6. UI
- **Design:** keins (Nutzerentscheidung 13.12.2026). Stil und Bausteine der bestehenden Einstellungen (`web/components/settings/`, Tokens aus `web/index.css`).
- **Komponenten (shadcn):** Select (Modell), Input `type=number`, Switch (Gerät aktiv), Button, AlertDialog (Löschen, Token-Anzeige), Badge (Quelle, Endgrund, Status).
- **Einstellungen:** Abschnitte „Sprachsitzung“ (Formular, Speichern) und „Geräte“ (Zeile: Name, Switch, „Token neu“, „Löschen“; darunter Namensfeld + „Gerät hinzufügen“). Nach Anlegen/Erneuern zeigt ein Dialog einmalig die vollständige URL `ws://…/device/ws?token=…` mit „Kopieren“. Link „Test und Messung“ → `#test`.
- **Test (`#test`):** Kopf mit Zurück und „Aktualisieren“; Karten Gerätestatus, Kennzahlen, Kosten; Warnhinweis; Gesprächsliste, Zeile klappt auf ganzer Fläche auf. Zustände: leer („Noch keine Gespräche“), Ladefehler. iPhone: einspaltig, Touch-Ziele ≥ 44 px.

## 7. Builder-Entscheidungen
| Thema | Entscheidung | Grund |
|---|---|---|
| WebSocket-Server | `ws` direkt statt `@hono/node-ws` 1.3 | Der Geräte-Port darf keine Hono-Route kennen; `ws` erlaubt Ablehnen vor dem Upgrade und beantwortet Pings selbst |
| WebSocket zu OpenAI | eingebautes `WebSocket` statt SDK `LiveWS` | per Spike belegt; `LiveWS` bräuchte `ws` und bietet hier nichts zusätzlich |
| Abtastrate | Sitzung 24 kHz, Mikrofon hochrechnen (linear) | Ein Format für beide Richtungen; so bleibt die Ausgabe unverändert |
| Antwortende, Unterbrechung | aus Lautstärke der Ausgabe und Nutzer-Transkript abgeleitet | Die API meldet beides nicht (Spike) |
| Zielwert Sitzungsaufbau < 500 ms | nicht erreichbar, gemessen 0,85–1,6 s | Der Vorlauf-Puffer überbrückt; Wert steht auf der Testseite |
| Keep-Alive zu OpenAI | entfällt | Spike: zweite Verbindung nicht schneller |
| Standardmodell | `gpt-live-1.1` für Gerät und Browser | `gpt-live-1` ist abgekündigt; Rückweg über die Einstellung |
| Transkripte ans Gerät | nicht gesendet | Keine Anforderung nutzt sie |
| `interrupt` vom Gerät | Sitzung bleibt, Ausgabe wird verworfen | Die API kennt keinen Abbruch; `stop` schließt |
| Geteilte Delegation | `server/delegation.ts`, Web importiert von dort | Dockerfile kopiert `server/`; keine zweite Kopie |
| Browser-Messung | Client meldet per `POST /api/conversations` | Der Server sieht WebRTC-Sitzungen nicht |

## 8. Tests
**Seams:** HTTP-Routen über `createApp`; Geräte-Port über echten WebSocket-Client gegen `startDeviceServer`; GPT Live über den Fake-Server `e2e/fixtures/live-server.ts` (URL per Konfiguration, Standard die echte); Zeit per injiziertem `now`/Fake-Timern.
Unit: Protokoll, Umrechnung, RMS, Validierung, Statistik. Integration: Gesprächsablauf Fake-Gerät ↔ Server ↔ Fake-Live. E2E: Einstellungen und Testseite. Testdaten: je Test eigene DB (`:memory:` bzw. Temp-Verzeichnis), eigene Ports (Port 0), Geräte/Server mit Zufallsnamen und Aufräumen im Test.

## 9. Aufgaben
| ID | Titel | Abhängig | Datei |
|---|---|---|---|
| T01 | Fundament: Schema, Einstellungen-API, Konfiguration | – | [T01](0002-geraete-endpunkt-gpt-live/T01.md) |
| T02 | Werkzeuge ohne HTTP, Delegation geteilt | – | [T02](0002-geraete-endpunkt-gpt-live/T02.md) |
| T03 | GPT-Live-Sitzung per WebSocket | T01 | [T03](0002-geraete-endpunkt-gpt-live/T03.md) |
| T04 | Geräte-Port, Anmeldung, Protokoll | T01 | [T04](0002-geraete-endpunkt-gpt-live/T04.md) |
| T05 | Gesprächsablauf und Ton | T03, T04 | [T05](0002-geraete-endpunkt-gpt-live/T05.md) |
| T06 | Werkzeuge und Bestätigung auf dem Geräte-Weg | T02, T05 | [T06](0002-geraete-endpunkt-gpt-live/T06.md) |
| T07 | Messung speichern, `/api/test` | T06 | [T07](0002-geraete-endpunkt-gpt-live/T07.md) |
| T08 | Kostenschutz im Browser | T07 | [T08](0002-geraete-endpunkt-gpt-live/T08.md) |
| T09 | Einstellungen: Sprachsitzung und Geräte | T01 | [T09](0002-geraete-endpunkt-gpt-live/T09.md) |
| T10 | Testseite | T07, T09 | [T10](0002-geraete-endpunkt-gpt-live/T10.md) |
| T11 | Compose, Doku, Abnahmeliste | T08, T10 | [T11](0002-geraete-endpunkt-gpt-live/T11.md) |

## 10. Offene Punkte
- Abnahme mit dem ReSpeaker erst nach Spec 0003. Ob `usage.seconds` der Rechnung entspricht, zeigt erst der Vergleich mit der OpenAI-Abrechnung.
