# 0005 – Spec: Timer, Wecker und Webradio am Gerät, Ansicht in der Web-App, Einstellungen nach Bereichen

- **Status:** In Progress · **Datum:** 2026-12-13
- **Quelle:** [Plan 0005](../plans/0005-timer-wecker-radio.md) · **Fortschritt:** [tasks.json](0005-timer-wecker-radio.tasks.json)
- **Größe:** groß (4 Treffer: 12 Aufgaben, Schichten DB/Server/UI/Firmware, > 800 Zeilen, externe Integration) → Orchestrator + Subagenten
- **Umsetzung:** Skill `stefan:implement`, Branch `feature/0005-timer-wecker-radio` (besteht, enthält den Plan)
- **Vorab vom Nutzer:** keine. Nach dem Deploy: Gerät neu flashen, Media Player zuordnen, Favoriten anlegen, am Gerät abnehmen (Abschnitt 10).

## 1. Umfang
Assist führt Timer und Wecker je Gerät und lässt den ReSpeaker bei Ablauf lokal klingeln, ohne GPT-Live-Sitzung und ohne Home Assistant. Webradio startet per Sprache oder Klick auf dem Media Player des Geräts. Eine neue Ansicht zeigt und bedient Timer, Wecker und Radio; die Einstellungen werden in Bereiche gegliedert.

**Nicht im Umfang:** Schlummern, Ansage des Namens, eigener Ton je Eintrag oder je Gerät, Umwandeln von Tondateien, Nachklingeln oder Benachrichtigung bei nicht verbundenem Gerät, Klingeln in der Web-App, Radio auf fremden Media Playern, freie Sendersuche in der Web-App, iPhone-Design und -Tests der Ansicht „Timer, Wecker, Radio“, iPad, Android, Umbau des HA-Weckers im Gerät (`alarm_time`, `alarm_on`, `alarm_action`), neue E2E-Tests (Wunsch des Nutzers).
**Bewusst akzeptierte Risiken:** Ein Eintrag, der fällig wird, während der Server neu startet oder das Gerät nicht verbunden ist, verfällt. Stream-Adressen der Favoriten gibt der eingeloggte Nutzer frei ein; abgerufen werden sie von Home Assistant, nicht von Assist. Die Sendersuche schickt nur den Sendernamen an den öffentlichen Dienst radio-browser.info. Hochgeladene Tondateien sind am Geräte-Port ohne Anmeldung abrufbar, für jeden im LAN, der den zufälligen Dateinamen kennt.

## 2. Stack, Plattformen, Struktur
Bestehendes Projekt; Befehle, E2E-Weg und Test-Geräte laut `CLAUDE.md`. Keine neue npm-Abhängigkeit (`radix-ui` ist vorhanden). Zeitrechnung mit `Temporal` (Node 26, global), Zeitzone fest `Europe/Berlin`.
- **Plattformen:** Ansicht „Timer, Wecker, Radio“ nur Desktop (`desktop`); Einstellungen Desktop und iPhone (`desktop`, `iphone`); nur dunkel.
- **Neue Ordner:** `server/schedule/` (Speicher, Zeitrechnung, Auslöser, Routen), `server/radio/` (Sender, Wiedergabe, Routen), `server/sounds/` (Klingeltöne), Dateien in `DATA_DIR/sounds/`, `web/components/timer/` (Ansicht), `web/lib/schedule.ts`, `web/lib/radio.ts`. Tests neben dem Code (`*.test.ts`).
- **Firmware:** Fork `~/dev/pipecat-homeassistant` (Remote `fork` = `StefanW86/pipecat-homeassistant`), Komponente `components/va_pipecat`; Geräte-YAML `docs/esphome/respeaker-assist.yaml`.

## 3. Datenmodell
Alles in `assist.db` (`DATA_DIR`).
- `devices`: neue Spalte `media_player TEXT` (null = nicht zugeordnet); bestehende DBs per `ALTER TABLE … ADD COLUMN`, wenn sie fehlt.
- `radio_favorites(id INTEGER PK AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, url TEXT NOT NULL, created_at TEXT NOT NULL)`.
- `ring_sounds(id INTEGER PK AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, file TEXT NOT NULL UNIQUE, format TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL)`; `file` = 32 zufällige Bytes als base64url plus Endung (`.flac`, `.mp3`, `.wav`), die Datei liegt unter `DATA_DIR/sounds/<file>`. Tabelle `settings`: Schlüssel `ring_sound_timer`, `ring_sound_alarm` (ID eines Tons; fehlt = eingebauter Ton).
- `schedule_entries(id INTEGER PK AUTOINCREMENT, device_id INTEGER NOT NULL, kind TEXT CHECK (kind IN ('timer','alarm')), name TEXT NOT NULL DEFAULT '', duration_s INTEGER, time TEXT, weekdays TEXT NOT NULL DEFAULT '', enabled INTEGER NOT NULL DEFAULT 1, due_at TEXT, last_result TEXT CHECK (last_result IN ('rang','missed')), last_at TEXT, created_at TEXT NOT NULL)`.
  - `time` = `HH:MM` (Wecker), `weekdays` = z. B. `1,2,3,4,5` (1 = Montag … 7 = Sonntag; leer = einmalig), `due_at`/`last_at` = UTC-ISO.
  - Zustand (abgeleitet): `running` (`due_at` gesetzt, aktiv) · `off` (wiederkehrend, `enabled = 0`, `due_at` null) · `rang`/`missed` (einmalig erledigt, `due_at` null, `last_result` gesetzt).
  - Einträge ohne vorhandenes Gerät und erledigte einmalige Einträge älter als 1 h werden beim Lesen und beim Auslösen gelöscht.

## 4. Schnittstellen
**Geräteprotokoll** (Server → Gerät, Text): `{"type":"ring"}` für den eingebauten Ton, `{"type":"ring","url":"http://<DEVICE_BIND>:<DEVICE_PORT>/device/sound/<file>"}` für einen eigenen. Keine weiteren Felder (das Gerät sucht Teilstrings; `"phase":"…"` darf nicht vorkommen). Alte Firmware ignoriert die Nachricht.

**Geräte-Port:** `GET /device/sound/<file>` liefert die Tondatei ohne Anmeldung (`Content-Type` `audio/flac`, `audio/mpeg`, `audio/wav`, `Content-Length`); alles andere 404.

**Sprachwerkzeuge** (Function-Tools der Delegation, Browser über `/api/tools/:name`). `device` = Gerätename, optional:
| Werkzeug | Argumente | Ergebnis |
|---|---|---|
| `timer_set` | `duration_s`, `name?`, `device?` | Eintrag |
| `alarm_set` | `time` (`HH:MM`), `date?` (`YYYY-MM-DD`), `weekdays?` (1–7), `name?`, `device?` | Eintrag |
| `schedule_list` | `device?` | `{ now, entries }` (alle Geräte, mit `remaining_s` bzw. `due_at`, Zustand, Gerätename) |
| `schedule_update` | `id`, dazu `duration_s?`, `time?`, `date?`, `weekdays?`, `name?`, `enabled?` | Eintrag |
| `schedule_delete` | `id` | `{ status: "done" }` |
| `radio_play` | `station`, `device?` | `{ status: "done", station, device }` |
| `radio_stop` / `radio_status` | `device?` | Status |
| `radio_volume` | `volume_pct` (0–100), `device?` | Status |

Fehler als `{ error }`: `device_required` und `unknown_device` (jeweils mit `devices: string[]`), `invalid_duration`, `invalid_time`, `in_past`, `not_found`, `no_media_player`, `station_not_found`, `search_failed`, `ha_failed`.

**HTTP** (alle hinter dem bestehenden Login):
- `GET /api/schedule` → `{ now, entries: Entry[], devices: { id, name, connected }[] }`; `Entry = { id, kind, deviceId, deviceName, name, durationS, time, weekdays: number[], date, enabled, dueAt, state, lastAt }`.
- `POST /api/schedule` (`{ kind, deviceId, name?, durationS | time, weekdays?, date? }`) → 201 Eintrag · `PUT /api/schedule/:id` (dieselben Felder, dazu `enabled?`) → Eintrag · `DELETE /api/schedule/:id` → 204. Fehler: 400 `{ errors: { feld: text } }`, 404.
- `GET /api/radio` → `{ favorites: { id, name }[], devices: { id, name, connected, hasMediaPlayer, state: "playing" | "idle" | "unavailable" | null, station: string | null, volumePct: number | null }[] }`.
- `POST /api/radio/:deviceId/play` (`{ favoriteId }`) · `POST /api/radio/:deviceId/stop` · `PUT /api/radio/:deviceId/volume` (`{ volumePct }`) → Gerätestatus. Fehler: 404, 409 `{ error: "no_media_player" }`, 502 `{ error: "ha_failed" }`.
- `GET /api/settings` zusätzlich `radioFavorites: { id, name, url }[]`, Geräte mit `mediaPlayer: string | null`, `ringSounds: { id, name, format, size }[]`, `ringTones: { timer: number | null, alarm: number | null }`.
- `POST /api/settings/ring-sounds` (`multipart/form-data`: `name`, `file`) → 201 Ton · `DELETE /api/settings/ring-sounds/:id` → 204 · `GET /api/settings/ring-sounds/:id/file` → Datei (zum Anhören im Browser) · `PUT /api/settings/ring-tones` (`{ timer, alarm }`, je ID oder `null`) → 204. Fehler: 400 `{ errors: { name?, file?, timer?, alarm? } }`, 404, 413 bei zu großem Körper.
- `POST /api/settings/radio/favorites`, `PUT|DELETE /api/settings/radio/favorites/:id` (`{ name, url }`); `PUT /api/settings/devices/:id` nimmt optional `mediaPlayer` (fehlt es, bleibt der Wert).

**Home Assistant** (über ha-mcp `ha_call_service`, `ha_get_state`): `media_player.play_media` mit `data: { media_content_id: <url>, media_content_type: "music" }`, `media_player.media_stop`, `media_player.volume_set` mit `data: { volume_level: 0–1 }`; Status aus `state`, `attributes.volume_level`.

**radio-browser.info** (geprüft 2026-12-13): `GET https://de1.api.radio-browser.info/json/stations/search?name=<q>&countrycode=DE&hidebroken=true&order=clickcount&reverse=true&limit=5` mit Kopf `User-Agent`; Antwort ist eine Liste mit `name`, `url_resolved`, `codec`, `hls`, `lastcheckok`.

## 5. Anforderungen
**Timer und Wecker**
- **REQ-01** Timer: Dauer 1 s bis 24 h, Name freiwillig, beliebig viele gleichzeitig. Fällig = Anlegezeit + Dauer. Ändern der Dauer startet den Timer mit der neuen Dauer neu.
- **REQ-02** Wecker einmalig: Uhrzeit, optional Datum. Ohne Datum gilt das nächste Vorkommen der Uhrzeit (heute, wenn noch nicht vorbei, sonst morgen). Datum und Uhrzeit in der Vergangenheit → Fehler.
- **REQ-03** Wecker wiederkehrend: Uhrzeit und mindestens ein Wochentag; fällig am nächsten passenden Tag. Nach dem Auslösen rückt er auf den nächsten Termin. Aus- und einschaltbar; beim Einschalten wird der nächste Termin neu berechnet.
- **REQ-04** Alle Zeiten gelten in `Europe/Berlin`. Bei der Zeitumstellung klingelt ein Wecker zur Wanduhrzeit; eine nicht existierende Uhrzeit (02:30 im März) rückt auf die nächste gültige, eine doppelte (02:30 im Oktober) klingelt einmal.
- **REQ-05** Ein Eintrag gehört genau einem Gerät. Wird das Gerät gelöscht, verschwinden seine Einträge. Umbenennen ändert nichts.
- **REQ-06** Einträge überleben einen Neustart des Servers. Beim Start gilt jeder Eintrag, dessen Fälligkeit schon vorbei ist, als verpasst.
- **REQ-07** Bei Fälligkeit sendet der Server dem Gerät genau einmal die Klingelnachricht (Abschnitt 4), auch während eines laufenden Gesprächs, und öffnet dafür keine GPT-Live-Sitzung. Der Eintrag gilt als geklingelt.
- **REQ-08** Ist das Gerät bei Fälligkeit nicht verbunden oder deaktiviert, klingelt nichts, auch nicht später; der Eintrag gilt als verpasst. Wiederkehrende Wecker laufen in beiden Fällen zum nächsten Termin weiter.
- **REQ-09** Einmalige Einträge bleiben nach dem Auslösen 1 h mit Zustand `rang` bzw. `missed` abfragbar und sichtbar, dann werden sie gelöscht.
- **REQ-10** Zwei gleichzeitig fällige Einträge desselben Geräts lösen jeweils aus (zwei Nachrichten); beide wechseln den Zustand.

**Gerät**
- **REQ-11** Empfängt das Gerät eine Klingelnachricht, schaltet es `timer_ringing` ein: Ton in Schleife, Klingel-LEDs, Musik leiser. „Stop“ oder 15 min beenden es (vorhandenes Verhalten). Ohne Verbindung zu Home Assistant funktioniert das ebenso.
- **REQ-37** Enthält die Klingelnachricht eine `url`, spielt das Gerät diese Datei in Schleife statt des eingebauten Tons. Läuft 3 s nach dem Start keine Wiedergabe, klingelt der eingebaute Ton. LEDs, „Stop“ und die 15 min gelten unverändert.

**Klingeltöne**
- **REQ-33** Eigene Töne hochladen: Name (1–40 Zeichen, eindeutig ohne Beachtung der Großschreibung) und Datei im Format FLAC, MP3 oder WAV (am Inhalt erkannt, nicht an der Endung), höchstens 2 MB, höchstens 20 Töne. Löschen entfernt Datei und Eintrag; war der Ton gewählt, gilt wieder der eingebaute.
- **REQ-34** Je ein Ton für Timer und für Wecker wählbar: „Eingebauter Ton“ (Vorgabe) oder ein eigener. Eigene Töne lassen sich in den Einstellungen anhören.
- **REQ-35** Die Klingelnachricht trägt die Adresse des für die Art des Eintrags gewählten Tons; ohne Wahl, bei fehlender Datei oder ohne `DEVICE_BIND`/`DEVICE_PORT` ist sie `{"type":"ring"}`.
- **REQ-36** Der Geräte-Port liefert unter `/device/sound/<file>` nur vorhandene Töne; unbekannte Namen, Unterpfade, `..` und andere Methoden als GET → 404. `/device/ws` verlangt weiter das Token.

**Sprache**
- **REQ-12** Die Werkzeuge aus Abschnitt 4 stehen am Gerät und in der Web-App zur Verfügung; Web-Ansicht und Werkzeuge nutzen dieselbe Fachlogik (Validierung, Zeitrechnung, Radio).
- **REQ-13** Zielgerät: genannter Name (ohne Beachtung der Großschreibung) → sonst das sprechende Gerät → sonst das einzige vorhandene Gerät → sonst Fehler `device_required` mit den Gerätenamen. Unbekannter Name → `unknown_device` mit den Gerätenamen.
- **REQ-14** Das Backend-Modell kennt Datum, Wochentag und Uhrzeit (`Europe/Berlin`) vom Sitzungsbeginn, damit „morgen um halb sieben“ stimmt. Es nennt Restzeiten und Termine nur aus `schedule_list`, nie aus dem Gedächtnis.
- **REQ-15** Der Hinweis fürs Sprachmodell am Gerät nennt den Namen des Geräts statt fest „Küche“.

**Radio**
- **REQ-16** Jedem Gerät ist höchstens ein Media Player zugeordnet (`media_player.<name>`, Kleinbuchstaben, Ziffern, Unterstrich; leer = keiner).
- **REQ-17** Favoriten: Name (1–40 Zeichen, eindeutig ohne Beachtung der Großschreibung) und Stream-Adresse (`http://` oder `https://`, höchstens 500 Zeichen). Anlegen, ändern, löschen.
- **REQ-18** `radio_play` sucht den Sender zuerst unter den Favoriten (Vergleich ohne Großschreibung, Leer- und Sonderzeichen: „wdr2“ trifft „WDR 2“; exakter Treffer vor Teiltreffer), sonst bei radio-browser.info unter den Sendern aus Deutschland (`countrycode=DE`): erster Treffer mit `lastcheckok = 1` und `hls = 0`. Kein Treffer → `station_not_found`; Dienst nicht erreichbar, Zeitüberschreitung (5 s) oder unlesbare Antwort → `search_failed`.
- **REQ-19** Wiedergabe, Stopp und Lautstärke gehen über Home Assistant an den zugeordneten Media Player. Ohne Zuordnung → `no_media_player`; Fehler von Home Assistant → `ha_failed`. Die Entitäts-Liste `HA_ENTITY_ALLOWLIST` gilt für den zugeordneten Media Player nicht.
- **REQ-20** Status je Gerät: `playing`, `idle` (alles andere Erreichbare) oder `unavailable`; der Sendername ist der zuletzt über Assist gestartete, solange der Zustand `playing` ist (nach einem Neustart des Servers unbekannt).

**Ansicht „Timer, Wecker, Radio“ (Desktop)**
- **REQ-21** Erreichbar über `#timer` und ein Uhr-Symbol neben dem Zahnrad auf dem Sprachbildschirm; „Zum Gespräch“ führt zurück.
- **REQ-22** Zeigt alle Timer und Wecker aller Geräte: Timer mit sekündlich herunterlaufender Restzeit (`MM:SS`, ab 1 h `H:MM:SS`), Wecker mit Uhrzeit und nächstem Termin bzw. Wochentagen, jeweils Name (leer → „Timer“ bzw. „Wecker“), Gerät und Zustand (geklingelt seit, verpasst, ausgeschaltet). Die Daten werden alle 5 s neu geladen, solange die Ansicht offen ist.
- **REQ-23** „Timer oder Wecker“ öffnet einen Dialog: Art, Dauer (Stunden, Minuten, Sekunden) bzw. Uhrzeit, Name, Gerät, bei Weckern einmalig (Datum, Vorgabe nächstes Vorkommen) oder wiederkehrend (Wochentage). Fehler des Servers stehen am Feld; der Dialog bleibt offen. Gibt es kein Gerät, ist der Knopf gesperrt und ein Hinweis führt zu Einstellungen › Geräte.
- **REQ-24** Bearbeiten öffnet denselben Dialog mit den Werten (Art nicht änderbar); erledigte Einträge lassen sich nur löschen. Löschen geschieht ohne Rückfrage. Wiederkehrende Wecker haben einen Schalter.
- **REQ-25** Leerer Zustand je Abschnitt mit Hinweistext; Ladefehler als Meldung, die vorhandenen Daten bleiben stehen.
- **REQ-26** Radio je Gerät: verbunden oder nicht, laufender Sender mit Stopp, Lautstärke (Regler 0–100, gesendet beim Loslassen), Favoriten als Knöpfe (der laufende hervorgehoben). Ohne Media Player ein Hinweis mit Verweis auf Einstellungen › Geräte; ohne Favoriten ein Verweis auf Einstellungen › Radio. Fehler erscheinen als Meldung am Gerät.

**Einstellungen**
- **REQ-27** Sieben Bereiche: Assistent (Systemprompt), MCP-Server, Sprache und Live, Geräte, Radio, Klingeltöne, System (Test und Messung, Abmelden, Hinweis zu Home Assistant). Die Inhalte der bestehenden Bereiche bleiben unverändert.
- **REQ-28** Desktop (ab 1024 px): Navigation links, rechts nur der gewählte Bereich; `#settings` zeigt „Assistent“. Adressen `#settings/assistent|server|live|geraete|radio|toene|system`; `#settings/server/<id|new>` zeigt das Server-Formular im Bereich MCP-Server mit Weg zurück zur Liste.
- **REQ-29** iPhone: `#settings` zeigt die Bereichsliste mit je einer Zeile Zusammenfassung; ein Tap öffnet den Bereich als eigene Seite, der Zurück-Pfeil führt zur Liste, von dort zum Gespräch. Touch-Ziele ≥ 44 px.
- **REQ-30** Bereich Geräte: je Gerät Feld „Media Player in Home Assistant“ mit Speichern; ungültiger Wert als Fehler am Feld.
- **REQ-31** Bereich Radio: Favoriten als Liste mit Bearbeiten (Zeile wird zu zwei Feldern) und Löschen (mit Rückfrage), darunter Hinzufügen; Fehler am Feld. Leerer Zustand mit Hinweis.
- **REQ-38** Bereich Klingeltöne: zwei Auswahlfelder („Ton für Timer“, „Ton für Wecker“) mit Speichern; Liste der eigenen Töne mit Format und Größe, Anhören und Löschen (mit Rückfrage); darunter Hochladen (Name, Datei). Fehler am Feld. Leerer Zustand „Noch keine eigenen Töne“.
- **REQ-32** Bestehende Abläufe der Einstellungen (Prompt, Server anlegen/testen/löschen, Live, Geräte, Test und Messung, Abmelden) funktionieren unverändert; ihre E2E-Tests werden nur an die neue Navigation angepasst.

## 6. UI
- **Design:** https://claude.ai/artifact/SrxJBkA4H26Nc8keFyQhhv#page-p0005 (freigegeben 2026-12-13)
- **Stil:** vorhandenes Thema (`web/index.css`): Grund `#02060f`, Text `#cfe3ff`, gedämpft `#7fb6ff`, Primär `#2a7bff`, Akzent `#5fb0ff`, Fehler `#ff6b7a`/`#ff8f9a`, Warnung `#ffcf8f`, Karten `rgba(10,30,70,.55)` mit Rand `rgba(95,176,255,.25)`, Radius 8 px.
- **Komponenten** (`web/components/ui`, shadcn auf `radix-ui`): Knöpfe `Button` · Schalter `Switch` · Textfelder, Uhrzeit (`type="time"`), Datum (`type="date"`) `Input` · Gerät `Select` · Art und Wiederholung `RadioGroup` · Löschen-Rückfrage `AlertDialog` · neu: `Dialog` (Eintrag), `Slider` (Lautstärke), `ToggleGroup` (Wochentage). Dateiwahl: `Button`, der ein verstecktes `<input type="file">` öffnet; Anhören über ein `Audio`-Objekt.
- **Ansichten:**
  - Timer, Wecker, Radio: `project/desktop-timer.dc.html`, leer `project/desktop-timer-empty.dc.html`; Dialog `project/desktop-entry-alarm.dc.html`, mit Fehler `project/desktop-entry-timer.dc.html`.
  - Einstellungen Desktop: `project/desktop-settings-devices.dc.html` (Navigation, Bereich Geräte), `project/desktop-settings-radio.dc.html` (Bereich Radio, Bearbeiten, Fehler), `project/desktop-settings-sounds.dc.html` (Bereich Klingeltöne, Upload, Fehler).
  - Einstellungen iPhone: `project/iphone-settings-nav.dc.html` (Bereichsliste), `project/iphone-settings-devices.dc.html` (Bereichsseite).

## 7. Builder-Entscheidungen
| Thema | Entscheidung | Grund |
|---|---|---|
| Klingelnachricht | `{"type":"ring"}`, optional mit `url`; kein Stopp vom Server | Gerät beendet selbst („Stop“, 15 min) |
| Zugriff auf Töne | zufälliger Dateiname als einziger Schutz, kein Token in der Adresse | das Gerät loggt Adressen; Töne sind nicht geheim |
| Tonformat | FLAC, MP3, WAV unverändert ausliefern, keine Umwandlung | kein ffmpeg im Container; Formate des ESPHome-Media-Players |
| Töne je | Art (Timer, Wecker), nicht je Gerät oder Eintrag | so gefragt; einfachste Einstellung |
| Speicher | eigenes Modul `server/schedule/store.ts` auf `assist.db` | wie `measure/store.ts`; Einstellungs-Speicher bleibt schlank |
| Gerät gelöscht | Einträge ohne Gerät werden beim Lesen/Auslösen gelöscht | Fremdschlüssel gelten je Verbindung; so braucht es keinen Eingriff in den Einstellungs-Speicher |
| Auslöser | ein `setTimeout` auf den nächsten fälligen Eintrag, höchstens 1 h im Voraus, dann neu prüfen | übersteht Zeitumstellung und lange Wartezeiten ohne Sonderfälle |
| Datum fürs Modell | Zeile in den Backend-Anweisungen beim Sitzungsaufbau | Sitzungen dauern höchstens Minuten |
| Sendername im Status | zuletzt gestarteter Sender je Gerät im Speicher des Prozesses | Home Assistant liefert bei Streams keinen verlässlichen Titel |
| Sendersuche | ein Aufruf, nur Deutschland (Vorgabe des Nutzers), `de1`, bei Netzfehler einmal `de2` | ausländische Sender gehen über Favoriten |
| Media Player | Textfeld mit Formatprüfung, keine Auswahl aus HA | ein Wert je Gerät, selten geändert; Tippfehler zeigt `ha_failed` |
| Aktualisierung der Ansicht | Neuladen alle 5 s, Restzeit läuft im Browser | kein neuer Kanal nötig |
| Fork | Branch `feat/va-pipecat-ring` von `fork/main` in eigenem Worktree, nach erfolgreichem Kompilieren direkt nach `main` des Forks gemergt (Freigabe des Nutzers), Commit von `main` im YAML festgenagelt | Arbeitsverzeichnis des Forks hat fremde Änderungen |
| E2E | keine neuen E2E-Tests; bestehende werden an die Navigation angepasst | Wunsch des Nutzers |

**Annahmen ohne Beleg** (Abnahme am Gerät, Abschnitt 10): Home Assistant spielt eine Stream-Adresse per `play_media` auf dem ESPHome-Media-Player (HA wandelt ins FLAC-Format des Geräts). Klingeln während eines laufenden Gesprächs ist hörbar. Ein zweites `ring` während des Klingelns stört nicht. Der Media Player des Geräts spielt FLAC, MP3 und WAV von einer HTTP-Adresse als Durchsage in Schleife; der Rückfall auf den eingebauten Ton greift, wenn die Datei nicht lädt.

## 8. Tests
**Seams:** `openScheduleStore` und `createScheduler` mit Testuhr und Fake-Geräteverbindung; `createRadio` mit Fake-`ha` und Fake-`fetch`; Klingelton-Routen und Geräte-Port mit echten kleinen Tondateien (im Test erzeugt); `createTools().callTool`; HTTP-Routen über `createApp` (`app.request`); Geräte-Server mit echtem WebSocket (`server/device/server.test.ts`); reine Funktionen in `web/lib/*.ts`.
Ebenen: Unit (Zeitrechnung, Validierung, Sendersuche, Formatierung) · Integration (Speicher, Auslöser, Werkzeuge, Routen) · E2E nur die bestehende Suite, angepasst in T06, einmal vollständig im Abschluss. Firmware: `esphome config` und `esphome compile` per Docker.
Testdaten: jede Testdatei öffnet ihre eigene DB in einem temporären Verzeichnis und räumt sie ab; Zeit immer über die übergebene Uhr, nie `Date.now` oder echte Wartezeiten; kein Netz (radio-browser und Home Assistant sind Fakes). E2E legt Daten mit zufälligen Namen an und löscht sie wieder (`e2e/helpers.ts`).

## 9. Aufgaben
| ID | Titel | Abhängig | Datei |
|---|---|---|---|
| T01 | Zeitplan-Kern: Speicher und Zeitrechnung | – | [T01](0005-timer-wecker-radio/T01.md) |
| T02 | Auslöser und Klingelnachricht | T01 | [T02](0005-timer-wecker-radio/T02.md) |
| T03 | Radio-Kern, Favoriten, Media Player je Gerät | – | [T03](0005-timer-wecker-radio/T03.md) |
| T04 | Sprachwerkzeuge | T02, T03 | [T04](0005-timer-wecker-radio/T04.md) |
| T05 | HTTP-Schnittstellen für die Ansicht | T04 | [T05](0005-timer-wecker-radio/T05.md) |
| T06 | Einstellungen nach Bereichen | – | [T06](0005-timer-wecker-radio/T06.md) |
| T07 | Einstellungen: Radio-Favoriten und Media Player | T03, T06 | [T07](0005-timer-wecker-radio/T07.md) |
| T08 | Ansicht: Timer und Wecker | T05, T06 | [T08](0005-timer-wecker-radio/T08.md) |
| T09 | Ansicht: Radio je Gerät | T08 | [T09](0005-timer-wecker-radio/T09.md) |
| T10 | Firmware: Klingeln per Nachricht, eigener Ton | – | [T10](0005-timer-wecker-radio/T10.md) |
| T11 | Klingeltöne: Speicher, Upload, Auslieferung | T05 | [T11](0005-timer-wecker-radio/T11.md) |
| T12 | Einstellungen: Klingeltöne | T07, T11 | [T12](0005-timer-wecker-radio/T12.md) |

## 10. Offene Punkte
- Abnahme am Gerät durch den Nutzer nach Deploy und Flashen: Timer klingelt nach Ablauf, „Stop“ beendet; zwei Timer kurz nacheinander; Klingeln während eines Gesprächs und während Radio läuft; Wecker; eigener Klingelton für Timer und Wecker (je FLAC, MP3, WAV einmal), Rückfall bei gelöschter Datei; Radio starten/stoppen/Lautstärke per Sprache und in der Ansicht (belegt die Annahmen aus Abschnitt 7).
