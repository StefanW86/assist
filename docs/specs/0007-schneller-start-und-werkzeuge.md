# 0007 – Spec: Schnellerer Start, schnellere Werkzeug-Antworten, lautere Stimme

- **Status:** In Progress · **Datum:** 2026-12-21
- **Quelle:** [Plan 0007](../plans/0007-schneller-start-und-werkzeuge.md) · **Fortschritt:** [tasks.json](0007-schneller-start-und-werkzeuge.tasks.json)
- **Größe:** groß (4 Treffer: 8 Aufgaben, Schichten Server/UI/Gerät, > 800 Zeilen, externe Integration GPT Live) → Orchestrator + Subagenten
- **Umsetzung:** Skill `stefan:implement`, Branch `feature/0007-schneller-start-und-werkzeuge` (besteht, enthält Plan und Spec). Abschluss als Pull Request mit den Messwerten vorher/nachher (Wunsch des Nutzers), kein direkter Merge.
- **Vorab vom Nutzer:** keine. Nach dem Merge: Gerät mit der neuen YAML flashen und am Gerät abnehmen (Abschnitt 10).

## 1. Umfang
Der Geräte-Weg wird messbar (eine Logzeile je Gespräch, Messlauf gegen die echte API) und schneller: vorab geöffneter Socket zu GPT Live, Wecken vor dem Aktivierungston, niedriges Reasoning und parallele Werkzeug-Aufrufe im Backend, zwischengespeicherte HA-Entitätenliste. Die Stimme wird am Gerät um 9,5 dB angehoben.

**Nicht im Umfang:** dauerhaft offene Sitzung, Standby, Ton von vor dem Aktivierungswort, Zwischenspeicher für MCP-Lesezugriffe, Zwischenmeldung während laufender Aufgaben, Schnellmodus, `speech_eagerness`, Vorab-Kontext für die Wiki-Regelseite, Änderungen an `va_pipecat`, neue E2E-Tests und E2E-Läufe (Wunsch des Nutzers).

**Bewusst akzeptierte Risiken:** Das Offenhalten eines Sockets ohne `session.start` ist nicht dokumentiert (gemessen, abschaltbar, mit Rückfall). Der Messlauf nutzt den echten OpenAI-Schlüssel und liest echte HA-Zustände.

## 2. Stack, Plattformen, Struktur
Bestehendes Projekt, Befehle laut `CLAUDE.md`. Kein neues Paket. Node liegt unter `~/.nvm/versions/node/v26.13.0/bin` (vor dem Aufruf in `PATH` setzen).

| Zweck | Befehl |
|---|---|
| Einzeltest / alle Tests | `npx vitest run --reporter=dot --silent=passed-only <datei>` / `npx vitest run --reporter=dot --silent=passed-only` |
| Typecheck | `npm run typecheck` |
| Messlauf (echte API, kostet Sitzungsminuten) | `node scripts/bench.ts --env .env.preview` |
| YAML prüfen | `docker run --rm -v "$TMP":/config esphome/esphome:2026.11.3 config /config/respeaker-assist.yaml` (`$TMP`: Kopie der YAML und `secrets.yaml` mit Platzhaltern, nichts davon ins Repo) |

Neu: `server/measure/log.ts`, `server/live-warm.ts`, `server/ha/entityCache.ts`, `scripts/bench.ts`, `docs/specs/0007-schneller-start-und-werkzeuge/messwerte.md`.

## 3. Datenmodell
**Logzeile** (`DATA_DIR/conversations.log`, je Geräte-Gespräch eine Zeile JSON, Zeiten in ms ab dem Wecken, `null` = nicht eingetreten):

| Feld | Bedeutung |
|---|---|
| `id` | ID des Gesprächs in der Mess-DB |
| `at`, `device`, `end`, `billedS`, `wallS` | Beginn (ISO), Gerätename, Endgrund, berechnete und gemessene Sekunden |
| `warm` | `true`, wenn das Gespräch den Bereitschafts-Socket nutzte (ab T03) |
| `openMs` | Socket zu GPT Live offen (0 mit Bereitschafts-Socket) |
| `startMs` | `session.started` (wie `setup_ms` der DB) |
| `firstInputMs` | erster Mikrofon-Ton an OpenAI gesendet |
| `firstOutputMs` | erster lauter Ton von OpenAI (Begrüßung oder Antwort) |
| `outRmsDb`, `outPeakDb` | Pegel der lauten Ausgabe-Pakete vor der Verstärkung in dBFS, eine Nachkommastelle |
| `rounds[]` | `firstAudioMs` (wie bisher), `answerMs`, `backendMs` (Dauer je Modell-Anfrage), `tools` (`name`, `at`, `ms`), `tokens` (`requests`, `input`, `cached`, `output`; fehlt ohne Backend) |

Keine Gesprächstexte, keine Adressen, keine Token.

**Runde** (`Round` in `server/measure/store.ts`, JSON-Spalte `rounds`, kein Schema-Wechsel): zusätzlich optional `answerMs: number | null`, `backendMs: number[]`, je Werkzeug `at: number`.

**Einstellung:** `backendEffort` (`"none" | "low" | "medium" | "high"`, Standard `"low"`), gespeichert unter `backend_effort`.

## 4. Schnittstellen
- `GET /api/settings` und `PUT /api/settings/live`: `live.backendEffort`. Fehlt oder ungültig → 400 `{ errors: { backendEffort: "Ungültiger Wert." } }`.
- `session.start` (Gerät und Browser): `delegation.responses.reasoning = { effort }`, `delegation.responses.parallel_tool_calls = true`.
- Umgebungsvariable `LIVE_WARM` (`0` schaltet den Bereitschafts-Socket ab, sonst an).
- Home Assistant über ha-mcp: `ha_search` (Liste) und `ha_get_state` mit einer Liste von IDs. Antwort von `ha_get_state` mit Liste: `{ data: { states: { "<entity_id>": { state, attributes } }, errors: [{ entity_id, … }] } }`.

## 5. Anforderungen
**Messen**
- **REQ-01** Nach jedem Geräte-Gespräch steht genau eine Zeile nach Abschnitt 3 in `DATA_DIR/conversations.log`, auch bei gescheitertem Aufbau. Browser-Gespräche schreiben keine Zeile.
- **REQ-02** Ist die Datei vor dem Schreiben 5 MB groß oder größer, wird sie zu `conversations.log.1` (eine vorhandene wird ersetzt). Ein Schreibfehler erzeugt eine Warnung; Gespräch und DB-Eintrag bleiben unberührt.
- **REQ-03** `openMs`, `startMs`, `firstInputMs`, `firstOutputMs` entsprechen den Zeitpunkten aus Abschnitt 3.
- **REQ-04** `answerMs` einer Runde: vom letzten lauten Mikrofon-Paket bis zum ersten lauten Ausgabe-Paket ab dem Ende der Delegation; ohne Delegation oder ohne Ton danach `null`. `backendMs` enthält je Modell-Anfrage die Dauer von `response.created` bis zu ihrem Ende. Jedes Werkzeug hat `at` (Start, ms ab dem Wecken). `firstAudioMs` bleibt unverändert.
- **REQ-05** `outRmsDb` und `outPeakDb` gelten für alle lauten Ausgabe-Pakete des Gesprächs vor der Verstärkung; ohne laute Ausgabe `null`.
- **REQ-06** Der Messlauf spielt gegen die echte API ab und gibt je Messwert Median, Minimum und Maximum aus: Szenario „Aufbau“ (Begrüßung an, nur Stille) und drei gesprochene Fragen. Werkzeuge außer `ha_search` und `ha_get_state` beantwortet er mit einem Fehler, ohne sie auszuführen.
- **REQ-07** Die Baseline (Stand vor den Optimierungen, Backend-Modell wie in Prod: `gpt-6-sol`) steht in `messwerte.md`.

**Verbindungsaufbau**
- **REQ-08** Solange mindestens ein Gerät verbunden ist, hält der Server genau einen verbundenen Socket zu GPT Live ohne `session.start` bereit. Ohne verbundenes Gerät gibt es keinen.
- **REQ-09** Ohne Wecken sendet der Server nie `session.start`, auch nicht nach 30 min. Bleibt nach dem Wecken Sprache aus, endet das Gespräch wie bisher nach dem Nachfrage-Fenster plus 1,5 s. Nach jedem Gesprächsende ist keine Sitzung offen.
- **REQ-10** Beim Wecken nutzt das Gespräch den bereiten Socket: `session.start` geht sofort hinaus (`warm: true`, `openMs: 0`), und der Server öffnet sofort den nächsten Bereitschafts-Socket.
- **REQ-11** Ist kein Socket bereit (im Aufbau, getrennt, abgeschaltet), öffnet das Gespräch wie bisher eine eigene Verbindung (`warm: false`).
- **REQ-12** Der Bereitschafts-Socket wird nach 4 min durch einen neuen ersetzt. Nach Abbruch oder Fehler folgt der nächste Versuch nach 1 s, danach jeweils verdoppelt bis höchstens 60 s; ein gelungener Aufbau setzt den Abstand zurück.
- **REQ-13** Kommt auf dem Bereitschafts-Socket binnen 2 s kein `session.started` oder schließt er vorher, wird er geschlossen und das Gespräch läuft über eine frische Verbindung weiter: `session.start` erneut, der bis dahin gepufferte Mikrofon-Ton kommt vollständig und in Reihenfolge an, das Gerät sieht keinen Fehler. Scheitert auch diese Verbindung, gilt das bisherige Verhalten (`session_failed`).
- **REQ-14** `LIVE_WARM=0` schaltet den Bereitschafts-Socket ab. Beim Beenden des Servers und wenn das letzte Gerät trennt, wird er geschlossen.
- **REQ-27** YAML: Nach dem Aktivierungswort folgt `va_pipecat.start` direkt auf die Unterbrechung einer laufenden Antwort; der Aktivierungston spielt danach, ohne `wait_until` und ohne die 400 ms. `docs/esphome/README.md` nennt die Änderung.

**Werkzeuge**
- **REQ-15** „Reasoning des Backends“ ist in Einstellungen → Live wählbar (Aus, Niedrig, Mittel, Hoch), Standard Niedrig, und gilt ab dem nächsten Gespräch.
- **REQ-16** Jede Sitzung sendet die gewählte Stufe und `parallel_tool_calls: true` (Abschnitt 4).
- **REQ-17** Der Backend-Prompt verlangt, voneinander unabhängige Werkzeuge im selben Schritt aufzurufen.
- **REQ-18** Der Sprach-Prompt richtet sich nach dem Live-Modell: Für `gpt-live-1` bleibt `Generate <|SpawnThinking|> when:` / `Do not generate <|SpawnThinking|> when:`. Für `gpt-live-1.1` und `gpt-live-1.2` steht `Delegate to the backend when:` / `Do not delegate when:`, und die Regel lautet „…, ohne an das Backend zu delegieren“. In beiden Fassungen steht die Regel, beim Delegieren zuerst einen kurzen Satz zu sagen, dass nachgeschaut bzw. es erledigt wird.
- **REQ-19** Der Messlauf nimmt die Reasoning-Stufe als Option.
- **REQ-20** `ha_search` mit `domain`: Die Liste der Entitäten (ID, Name, Domain, Bereich) kommt bis zu 10 min aus dem Zwischenspeicher, die Zustände kommen bei jedem Aufruf frisch aus einem einzigen `ha_get_state` mit allen IDs. Ergebnis wie bisher: höchstens 50 Einträge mit `entity_id`, `friendly_name`, `domain`, `state`, `area`, gefiltert nach der Allowlist.
- **REQ-21** `ha_search` mit `domain` und `query`: Treffer sind Einträge, deren Name oder ID die Anfrage enthält (Groß- und Kleinschreibung egal). Gibt es keinen, geht die Anfrage wie bisher an ha-mcp.
- **REQ-22** `ha_search` ohne `domain` bleibt unverändert.
- **REQ-23** Eine Liste, die ha-mcp unvollständig liefert (`entity_has_more`), wird nicht zwischengespeichert; der Aufruf läuft dann wie bisher. Scheitert der Abruf der Liste oder der Zustände, meldet das Werkzeug den Fehler, und nichts Veraltetes wird geliefert. Fehlt eine Entität in den Zuständen, entfällt sie im Ergebnis, und die Liste ihrer Domain wird verworfen.

**Lautstärke**
- **REQ-25** Die Stimme erreicht das Gerät bei „Verstärkung am Gerät“ 100 % mit dem Faktor 3,0, weich begrenzt wie bisher. Der Regler multipliziert zusätzlich (200 % → Faktor 6,0).
- **REQ-26** Der Hinweis am Regler nennt 100 % als Normalwert, bei dem die Stimme an die Musik angeglichen ist.

**Abnahme**
- **REQ-28** `messwerte.md` enthält die Messwerte nachher (gleicher Messlauf), den Vergleich `gpt-6-luna` gegen `gpt-6-sol` und eine Empfehlung für das Backend-Modell. `README.md`, `CLAUDE.md` und `.env.example` nennen Logdatei, Messlauf und `LIVE_WARM`.

## 6. UI
- **Design:** keins (ein Auswahlfeld im bestehenden Formular).
- **Komponenten:** `Select` und `Field` wie beim Feld „Backend-Modell“ in `web/components/settings/LiveForm.tsx`.
- **Ansicht:** Einstellungen → Live, neues Feld „Reasoning des Backends“ direkt unter „Backend-Modell“. Hinweis: „Weniger Reasoning antwortet schneller; gilt ab dem nächsten Gespräch.“

## 7. Builder-Entscheidungen
| Thema | Entscheidung | Grund |
|---|---|---|
| Warmhalten | Socket vorab öffnen statt Keep-Alive-Agent | DNS und TLS kosten 40 ms, die Annahme des WebSockets 550–650 ms |
| Alter des Bereitschafts-Sockets | 4 min | belegt sind 90 s Leerlauf; kurze Lebensdauer verringert tote Sockets, der Rückfall fängt den Rest |
| Rückfall | einmal, nach 2 s | gemessener Start auf offenem Socket: 330–680 ms |
| Logdatei | JSON-Zeilen im Datenverzeichnis, eine Generation Rotation | überlebt Neustarts des Containers, bleibt klein |
| Reasoning | Einstellung mit Standard Niedrig, keine Kopplung an das Modell | `none` und `low` nimmt die API für beide Modelle an |
| Prompt-Reihenfolge | Zeitzeile bleibt vorn | 98 % der Eingabe-Token kommen schon aus dem Cache |
| MCP-Lesezugriffe | kein Zwischenspeicher | 50–210 ms je Aufruf, veraltete Listen wären möglich |
| Grundverstärkung | 3,0 als Konstante | Stimme −23,6 dBFS RMS und −11,8 dBFS Spitze; ×3 hebt auf Radio-Pegel, die Spitze bleibt knapp am Knie des Begrenzers |
| Messlauf | Skript ohne eigene Tests | dünne Hülle um den Produktivcode, Ergebnis sind die Messwerte |

**Fakten** (Doku developers.openai.com und Messung gegen die API, 2026-12-21):
- Verbindung: `wss://api.openai.com/v1/live/sessions`, nur `Authorization`. Ein Socket ohne `session.start` blieb 90 s offen, startete in 380 ms, berechnet 0 s. Ein zweites `session.start` nach `session.closed` wird nicht beantwortet: je Sitzung ein Socket.
- `delegation.responses` nimmt `reasoning.effort` (`none`, `low` für `gpt-6-luna` und `gpt-6-sol` bestätigt), `parallel_tool_calls` und `service_tier` an; `session.started` gibt die Werte zurück.
- Automatische Ansage: `acknowledgement_delay_ms` steht für Responses-Delegation auf 0. Ein `session.thinking.append` oder `session.commentary.append` bricht ausstehende Ansagen ab.
- Standby nur für WebRTC. Die Begrüßung braucht laufenden Eingangston.
- Sprach-Prompt: Die Doku verlangt für `gpt-live-1.1`/`1.2` die Formulierung „Delegate to the backend“, `<|SpawnThinking|>` nur für `gpt-live-1`.
- ha-mcp: `ha_search` ohne `query` listet eine Domain, `ha_get_state` nimmt bis zu 100 IDs.
- Gerät: Ansage-, Medien- und Stimm-Eingang sind getrennte Eingänge des Mixers; Ton und Stimme können gleichzeitig spielen.

**Annahmen ohne Beleg** (Prüfpunkte): Leerlauf eines Sockets über 90 s hinaus (T03, durch Alter und Rückfall abgedeckt). Die Echounterdrückung hält den Aktivierungston aus dem Mikrofon-Ton (T07, Abnahme am Gerät).

## 8. Tests
**Seams:** `createConversations` mit Fake-Gerät und Fake-Live (`e2e/fixtures/live-server.ts`), `openLiveSession`, `createWarmSocket`, `haTools` mit gefälschtem ha-mcp, `buildSessionConfig`, Routen der Einstellungen.
Ebenen: Unit und Integration mit Vitest. Keine E2E. Testdaten: eigene DB und eigenes Verzeichnis je Test in einem temporären Ordner, danach gelöscht. Zeit über die übergebene Uhr bzw. Fake-Timer, kein Netz außer dem Fake-Live-Server. Erwartete Werte fest im Test.

## 9. Aufgaben
| ID | Titel | Abhängig | Datei |
|---|---|---|---|
| T01 | Zeitachse und Gesprächs-Log | – | [T01](0007-schneller-start-und-werkzeuge/T01.md) |
| T02 | Messlauf und Baseline | T01 | [T02](0007-schneller-start-und-werkzeuge/T02.md) |
| T03 | Bereitschafts-Socket | T02 | [T03](0007-schneller-start-und-werkzeuge/T03.md) |
| T04 | Backend: Reasoning, parallele Aufrufe, Prompts | T03 | [T04](0007-schneller-start-und-werkzeuge/T04.md) |
| T05 | Zwischenspeicher für HA-Entitäten | T02 | [T05](0007-schneller-start-und-werkzeuge/T05.md) |
| T06 | Grundverstärkung der Stimme | T03, T04 | [T06](0007-schneller-start-und-werkzeuge/T06.md) |
| T07 | Wecken vor dem Aktivierungston | – | [T07](0007-schneller-start-und-werkzeuge/T07.md) |
| T08 | Messwerte nachher, Empfehlung, Doku | T03, T04, T05, T06 | [T08](0007-schneller-start-und-werkzeuge/T08.md) |

T03 und T05 hängen an T02, weil die Baseline vor den Optimierungen gemessen sein muss; T04 folgt auf T03, weil beide den Messlauf und die Tests des Geräte-Wegs ändern.

## 10. Offene Punkte
Abnahme am Gerät nach Merge und Flashen, durch den Nutzer:
- Aktivierungswort: Ton sofort, Begrüßung deutlich früher als bisher; sie überlagert den Ton nicht störend.
- Der Aktivierungston löst keine eigene Runde aus. Sonst Schalter „Wake sound“ aus oder den YAML-Block zurücknehmen.
- Stimme und Radio klingen bei gleicher Lautstärke gleich stark; die Stimme verzerrt nicht.
- Eine Frage mit Werkzeug: Ansage sofort, Antwort schneller als bisher.
- Der Hinweis „Wiki-Seite ‚00 Regeln‘ immer zu Beginn lesen“ kostet je Gespräch zwei Modell-Anfragen. Entscheidung des Nutzers: Regeln in den Prompt-Zusatz übernehmen oder das Lesen einschränken.
