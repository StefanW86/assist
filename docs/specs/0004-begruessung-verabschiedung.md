# 0004 – Spec: Begrüßung und Verabschiedung am Gerät, Backend-Modell wählbar

- **Status:** In Progress · **Datum:** 2026-12-13
- **Quelle:** Interview vom 2026-12-13 · **Fortschritt:** [tasks.json](0004-begruessung-verabschiedung.tasks.json)
- **Größe:** klein (1 Treffer: externe Integration) → eine Session
- **Umsetzung:** Skill `stefan:implement`, Branch `feature/0004-begruessung-verabschiedung` von `main`
- **Vorab vom Nutzer:** keine. Nach dem Deploy beide Schalter in den Einstellungen einschalten und am ReSpeaker prüfen (Abschnitt 10).

## 1. Umfang
Auf dem Geräte-Weg begrüßt GPT Live nach dem Aktivierungswort selbst mit einem frei formulierten Satz und verabschiedet sich, bevor die Sitzung endet: nach einem höflichen Stopp-Wort und nach Ablauf des Nachfrage-Fensters. Beides ist in den Einstellungen einzeln schaltbar. Dazu wird das Backend-Modell der Delegation in den Einstellungen wählbar.

**Nicht im Umfang:** Browser-Weg, Telefon, feste Texte, eigene Stimme bzw. vorab erzeugte Ansagen, Änderungen am ESPHome-Gerät.
**User Stories:** Als Familienmitglied höre ich nach dem Aktivierungswort eine kurze Begrüßung und weiß, dass der Assistent zuhört. Wenn ich mich bedanke oder nichts mehr sage, verabschiedet er sich kurz, danach ist die Sitzung zu.
**Bewusst akzeptierte Risiken:** Begrüßung und Verabschiedung kosten je Gespräch einige Sekunden Live-Zeit. Die Doku garantiert nicht, dass das Modell die Begrüßung spricht.

## 2. Stack, Plattformen, Struktur
Bestehendes Projekt, Befehle und Geräte laut `CLAUDE.md`. Neue Dateien nur bei Bedarf neben `server/device/conversation.ts`.

## 3. Datenmodell
Tabelle `settings`, zwei neue Schlüssel: `device_greeting`, `device_farewell` (`"1"`/`"0"`). Fehlt ein Schlüssel, gilt aus (`LIVE_DEFAULTS`: beide `false`). Dazu `live_backend_model`; fehlt er, gilt `LIVE_BACKEND_MODEL` aus der Umgebung, sofern in der Liste, sonst `gpt-6-luna`.

## 4. Schnittstellen
- `GET /api/settings` → `live` zusätzlich mit `deviceGreeting: boolean`, `deviceFarewell: boolean`.
- `live` zusätzlich mit `backendModel: "gpt-6-luna" | "gpt-6-sol"` (Doku `live-delegation`: `gpt-6-luna` als Start, `gpt-6-sol` für komplexere Aufgaben).
- `PUT` der Live-Einstellungen (bestehende Route) verlangt die drei neuen Felder (zwei Boolean, ein Modell aus der Liste); sonst 400 mit Feldfehler wie bei den übrigen Feldern.
- GPT Live (Doku `live-conversations`, `live-delegation`, geprüft 2026-12-13):
  - Begrüßung: `session.start` mit `session.input: [{ type: "message", role: "developer", content: [{ type: "input_text", text }] }]`; danach weiter Ton senden, auch Stille.
  - Gesprochene Antwort ohne Nutzer-Ton: `{ type: "session.thinking.append", delegation_id: null, content }`.

## 5. Anforderungen
- **REQ-01** Einstellungen → Live zeigt zwei Schalter „Begrüßung am Gerät“ und „Verabschiedung am Gerät“ mit je einem Satz Hinweis (kostet Live-Zeit). Speichern und Neuladen behalten den Zustand. Standard: beide aus.
- **REQ-02** Begrüßung an: `session.start` enthält genau eine Entwickler-Nachricht mit dem Auftrag, die Person jetzt mit einem einzigen kurzen Satz auf Deutsch zu begrüßen und dann zuzuhören, samt aktueller Uhrzeit (`Europe/Berlin`, `HH:MM`). Begrüßung aus: kein `input` (Sitzung wie bisher).
- **REQ-03** Das Gerät sendet nach `session.started` weiter Ton an Live, auch vor der ersten Äußerung (heutiges Verhalten, per Test belegt).
- **REQ-04** Die Begrüßung läuft über den normalen Ausgabeweg: Phase `speaking`, danach `listening` mit Nachfrage-Fenster; Dazwischensprechen unterbricht sie wie jede Antwort.
- **REQ-05** Messung: Der Ton der Begrüßung zählt nicht als `firstAudioMs` einer Runde. Ihr Text steht als eigene Runde mit leerem Nutzer-Text am Anfang des Gesprächs.
- **REQ-06** Stopp-Wörter haben zwei Klassen. Höflich: danke, danke schön, dankeschön, vielen dank, das wars, das war es, das war alles, tschüss, tschüs, ciao, bis später, schon gut. Hart: stopp, stop, halt, abbrechen, abbruch, beenden, ende, sei still, ruhe. Enthält eine Äußerung ein hartes Wort, gilt sie als hart. Füllwörter und die 700 ms Ruhezeit bleiben wie bisher; der Browser unterscheidet nicht.
- **REQ-07** Verabschiedung an, höfliches Stopp-Wort: Der Server sendet `session.thinking.append` (`delegation_id: null`) mit dem Auftrag, sich mit einem einzigen kurzen Satz zu verabschieden und sonst nichts zu sagen. Die Sitzung endet, sobald die erste Ausgabe danach beendet ist (bestehende Erkennung: 600 ms Stille nach `speaking`), mit Grund `stop` und Phase `idle`.
- **REQ-08** Verabschiedung an, Nachfrage-Fenster läuft ab: wie REQ-07 mit Grund `follow_up_expired`, aber nur, wenn das Gespräch mindestens eine Nutzer-Äußerung hatte. Ohne Äußerung (Fehlauslösung) endet es stumm.
- **REQ-09** Während der Verabschiedung leitet der Server keinen Mikrofon-Ton weiter, wertet keine Transkripte aus und unterbricht nicht bei Dazwischensprechen. `stop` oder `interrupt` vom Gerät, Trennen und die Sitzungs-Obergrenze beenden sofort wie bisher.
- **REQ-10** Beginnt binnen 3 s nach dem Auftrag keine Ausgabe, oder dauert die Verabschiedung länger als 8 s, endet die Sitzung trotzdem (laufende Ausgabe wird mit `interrupt stopped` abgebrochen).
- **REQ-11** Hartes Stopp-Wort, `flush` vom Gerät oder Verabschiedung aus: sofortiges stummes Ende wie bisher. Läuft beim Auslöser eine Delegation, endet die Sitzung ebenfalls sofort und stumm.
- **REQ-12** Der Text der Verabschiedung wird an den Assistenten-Text der letzten Runde angehängt; `billedSeconds` und `endReason` werden wie bisher gemeldet.
- **REQ-13** Einstellungen → Live bietet „Backend-Modell“ mit `gpt-6-luna` und `gpt-6-sol` zur Wahl. Der gespeicherte Wert steht ab dem nächsten Gespräch in `delegation.responses.model`, im Browser, am Gerät und am Telefon. Ohne gespeicherten Wert gilt der bisherige aus `LIVE_BACKEND_MODEL`.

## 6. UI
- **Design:** keins (zwei Schalter und eine Auswahl in bestehendem Formular; Auswahl mit `Select` wie beim Live-Modell).
- **Komponenten:** `Switch` und `Label` aus `web/components/ui`, Aufbau wie die übrigen Felder in `LiveForm.tsx`; gespeichert wird mit dem vorhandenen Knopf des Formulars.

## 7. Builder-Entscheidungen
| Thema | Entscheidung | Grund |
|---|---|---|
| Auslöser der Verabschiedung | immer `session.thinking.append`, auch nach „Danke“ | ein Weg für beide Auslöser; antwortet das Modell zusätzlich von selbst, endet die Sitzung nach der ersten Ausgabe |
| Standard | beide Schalter aus | kostet Live-Zeit, bestehende Tests und Verhalten bleiben |
| Fehlauslösung | keine Verabschiedung ohne Nutzer-Äußerung | sonst spricht das Gerät zweimal ins Leere |
| Uhrzeit im Auftrag | vom Server | das Modell kennt die Zeit nicht, soll aber passend grüßen können |
| E2E | keine neuen E2E-Tests (Wunsch des Nutzers) | Verhalten liegt im Server; die Schalter deckt der Routen-Test ab |

**Annahmen ohne Beleg** (am Gerät zu prüfen, Abschnitt 10): Das Modell spricht die Begrüßung zuverlässig; `session.thinking.append` löst auch dann eine gesprochene Antwort aus, wenn gerade keine Delegation offen ist und der Nutzer eben gesprochen hat.

## 8. Tests
**Seams:** `createConversations` mit Fake-Gerät und Fake-Live (`server/device/conversation.test.ts`), Einstellungs-Routen und -Speicher, `isStopPhrase` bzw. die neue Klassifizierung. Ebenen: Unit (Stopp-Klassen, Validierung), Integration (Gesprächsablauf, Routen). Keine neuen E2E-Tests; die bestehende Suite läuft einmal im Abschluss. Zeiten im Test über die vorhandenen kurzen Fenster (`FOLLOW_UP_S = 0.5`); die Grenzen aus REQ-10 sind dafür einstellbar zu übergeben.

## 9. Aufgaben
### T01 – Einstellungen und Schalter
**Ziel:** Beide Schalter und das Backend-Modell sind speicherbar; die Schalter erreichen den Geräte-Weg über `settings.getLive()`, das Modell jede Sitzung.
**Anforderungen:** REQ-01, REQ-13
**Dateien:** `server/settings/validate.ts`, `store.ts`, `routes.ts`, `server/live.ts`, `server/phone.ts` (+ Tests), `web/lib/settings.ts`, `web/components/settings/LiveForm.tsx`
**Testfälle:**
- [ ] Ohne gespeicherte Werte liefert `getLive()` beide `false`; nach `setLive` mit `true` bleiben sie über ein Neuöffnen des Speichers erhalten.
- [ ] `PUT` mit beiden Feldern speichert, `GET /api/settings` liefert sie; fehlt ein Feld oder ist es kein Boolean → 400 mit Feldfehler, nichts gespeichert.
- [ ] Backend-Modell: ohne gespeicherten Wert liefert `getLive()` den Wert aus der Konfiguration (unbekannter Wert dort → `gpt-6-luna`); nach Speichern von `gpt-6-sol` steht es in `delegation.responses.model` der Sitzung (Browser-Route, Gerät, Telefon). Ein Modell außerhalb der Liste → 400.
- [ ] Bestehende Tests der Live-Einstellungen bleiben grün (um die neuen Felder ergänzt).

### T02 – Begrüßung
**Abhängig von:** T01 · **Anforderungen:** REQ-02 bis REQ-05
**Dateien:** `server/device/conversation.ts`, `server/live.ts` bzw. Sitzungsaufbau, Tests
**Testfälle:**
- [ ] Begrüßung an: `session.start` enthält genau eine Entwickler-Nachricht mit Begrüßungsauftrag und Uhrzeit `HH:MM` der Testuhr; aus: kein `input`.
- [ ] Vor der ersten Äußerung kommt Mikrofon-Ton (auch Stille) bei Live an.
- [ ] Fake spricht nach `session.started`: Phasen `speaking` → `listening` mit `follow_up`; ein Nutzer-Transkript währenddessen führt zu `interrupt barge_in`.
- [ ] Gesprächsende: erste Runde `{ user: "", assistant: <Begrüßung>, firstAudioMs: null }`; die Runde der ersten echten Frage misst `firstAudioMs` ab ihrem eigenen lauten Mikrofon-Paket.

### T03 – Verabschiedung
**Abhängig von:** T01 · **Anforderungen:** REQ-06 bis REQ-12
**Dateien:** `server/stopWords.ts`, `server/device/conversation.ts`, Tests
**Testfälle:**
- [ ] Klassifizierung: „Danke“, „Okay, tschüss“ → höflich; „Stopp“, „Sei still“, „Stopp, danke“ → hart; „Ja, danke“, „Stopp die Musik“ → kein Stopp-Wort. `isStopPhrase` und der Browser-Weg verhalten sich wie bisher.
- [ ] An, „Okay, danke“: Live erhält `session.thinking.append` mit `delegation_id: null`; nach der Ausgabe des Fakes `session.close`, Grund `stop`, Phase `idle`; der Text hängt an der letzten Runde.
- [ ] An, Fenster läuft nach einer beantworteten Frage ab: Auftrag, Ausgabe, dann Ende mit `follow_up_expired`. Ohne Nutzer-Äußerung: kein Auftrag, stummes Ende.
- [ ] Während der Verabschiedung: Mikrofon-Ton kommt nicht bei Live an, ein Nutzer-Transkript löst kein `barge_in` aus; `stop` vom Gerät beendet sofort.
- [ ] Keine Ausgabe binnen der Startgrenze → Ende; Ausgabe über die Höchstdauer → `interrupt stopped` und Ende.
- [ ] Aus, hartes Stopp-Wort, `flush` oder laufende Delegation: kein Auftrag, sofortiges Ende (bestehende Tests bleiben grün).

## 10. Offene Punkte
- Abnahme am Gerät durch den Nutzer: Begrüßung kommt nach dem Aktivierungswort (wie schnell, wie zuverlässig), Verabschiedung nach „Danke“ und nach Schweigen, kein doppeltes Verabschieden, „Stopp“ bleibt stumm.
