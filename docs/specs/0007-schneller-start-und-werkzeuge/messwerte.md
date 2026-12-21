# Messwerte

## Vorher

- Commit: 959a048 (`scripts/bench.ts`, sonst Stand vor den Optimierungen)
- Datum: 2026-12-21
- Aufruf: `node scripts/bench.ts --env .env.preview --runs 3 --szenario alle --backend gpt-6-sol` (Live-Modell `gpt-live-1.2`)
- Zeiten in ms, Pegel in dBFS.

| Messwert | Median | Minimum | Maximum | Anzahl |
|---|---|---|---|---|
| Aufbau openMs | 610 | 606 | 644 | 3 |
| Aufbau setupMs | 1002 | 987 | 1035 | 3 |
| Aufbau firstOutputMs | 1901 | 1869 | 1955 | 3 |
| Aufbau outRmsDb | -22.6 | -24.8 | -21.3 | 3 |
| Aufbau outPeakDb | -9.8 | -11.2 | -8.3 | 3 |
| Frage 1 (Wie spät ist es?) firstAudioMs | 2082 | 2075 | 2084 | 3 |
| Frage 1 (Wie spät ist es?) answerMs | 4378 | 3670 | 4480 | 3 |
| Frage 1 (Wie spät ist es?) backendMs Summe | 1722 | 1146 | 1777 | 3 |
| Frage 1 (Wie spät ist es?) backendMs Anzahl | 1 | 1 | 1 | 3 |
| Frage 1 (Wie spät ist es?) Token ein | 6993 | 6993 | 6994 | 3 |
| Frage 1 (Wie spät ist es?) Token aus | 49 | 35 | 108 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) firstAudioMs | 2359 | 2068 | 2365 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) answerMs | 5452 | 4759 | 5559 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) backendMs Summe | 1788 | 1540 | 2132 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) backendMs Anzahl | 2 | 2 | 2 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Token ein | 15230 | 15228 | 15240 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Token aus | 54 | 53 | 63 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Werkzeug ha_search ms | 352 | 348 | 397 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) firstAudioMs | 2248 | 2055 | 2344 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) answerMs | 5244 | 4854 | 5248 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) backendMs Summe | 2325 | 1955 | 2338 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) backendMs Anzahl | 1 | 1 | 1 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Token ein | 6997 | 6997 | 6997 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Token aus | 224 | 216 | 244 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Werkzeug web_search ms | 859 | 611 | 1043 | 3 |

Berechnete Sekunden aller Gespräche: 95; Wanduhr: 147.2 s

## Nachher

- Commit: 005d0e0 (Stand nach dem Rückbau des Zwischenspeichers, Revert fd1267f; dazu die Diagnose in `scripts/bench.ts`). Lauf 3 stammt noch vom Stand 4511000 (nur Aufbau, vom Rückbau nicht berührt).
- Datum: 2026-12-21, Live-Modell `gpt-live-1.2`, `.env.preview` mit `LIVE_WARM=1`
- Zeiten in ms, Pegel in dBFS; Werkzeugzeilen nur, wo das Werkzeug lief; „ohne Antwort“ zählt Gespräche, in denen keine Runde ein `answerMs` hat; „Frage zerlegt“ zählt Gespräche mit mehr als einer Runde mit Nutzertext; die Werte je Gespräch gelten über alle Runden. Lauf 1 lief vor dieser Auswertung (ohne Zeile „Frage zerlegt“, alle neun Antworten kamen an).

### Lauf 1: `node scripts/bench.ts --env .env.preview --runs 3 --szenario alle --backend gpt-6-sol --effort low`

| Messwert | Median | Minimum | Maximum | Anzahl |
|---|---|---|---|---|
| Aufbau openMs | 0 | 0 | 0 | 3 |
| Aufbau setupMs | 582 | 403 | 990 | 3 |
| Aufbau firstOutputMs | 1549 | 1470 | 1952 | 3 |
| Aufbau outRmsDb | -24.6 | -25.9 | -24.1 | 3 |
| Aufbau outPeakDb | -12.5 | -12.5 | -11.2 | 3 |
| Frage 1 (Wie spät ist es?) firstAudioMs | 2180 | 1968 | 2577 | 3 |
| Frage 1 (Wie spät ist es?) answerMs | 3076 | 2562 | 4675 | 3 |
| Frage 1 (Wie spät ist es?) backendMs Summe | 967 | 834 | 1119 | 3 |
| Frage 1 (Wie spät ist es?) backendMs Anzahl | 1 | 1 | 1 | 3 |
| Frage 1 (Wie spät ist es?) Token ein | 7042 | 7042 | 7043 | 3 |
| Frage 1 (Wie spät ist es?) Token aus | 12 | 12 | 29 | 3 |
| Frage 1 (Wie spät ist es?) ohne Antwort | Anzahl 0 von 3 | - | - | 3 |
| Frage 2 (Ist das Licht in der Küche an?) firstAudioMs | 2268 | 1863 | 2357 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) answerMs | 4760 | 4456 | 5150 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) backendMs Summe | 1877 | 1602 | 1886 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) backendMs Anzahl | 2 | 2 | 2 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Token ein | 15326 | 15326 | 15330 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Token aus | 53 | 50 | 53 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) ohne Antwort | Anzahl 0 von 3 | - | - | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Werkzeug ha_search ms | 354 | 353 | 448 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) firstAudioMs | 2041 | 1539 | 2435 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) answerMs | 5041 | 4440 | 5133 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) backendMs Summe | 2195 | 1970 | 2684 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) backendMs Anzahl | 1 | 1 | 1 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Token ein | 7045 | 7045 | 7045 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Token aus | 201 | 166 | 209 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) ohne Antwort | Anzahl 0 von 3 | - | - | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Werkzeug web_search ms | 737 | 648 | 1323 | 3 |

Berechnete Sekunden aller Gespräche: 85; Wanduhr: 140.3 s. Alle neun Antworten kamen an.

### Lauf 2: `node scripts/bench.ts --env .env.preview --runs 3 --szenario alle --backend gpt-6-luna --effort low`

| Messwert | Median | Minimum | Maximum | Anzahl |
|---|---|---|---|---|
| Aufbau openMs | 0 | 0 | 0 | 3 |
| Aufbau setupMs | 505 | 396 | 547 | 3 |
| Aufbau firstOutputMs | 1472 | 1466 | 1514 | 3 |
| Aufbau outRmsDb | -23.8 | -24.6 | -23 | 3 |
| Aufbau outPeakDb | -10.8 | -13 | -10.2 | 3 |
| Frage 1 (Wie spät ist es?) firstAudioMs | 2074 | 1975 | 2272 | 3 |
| Frage 1 (Wie spät ist es?) answerMs | 3773 | 3170 | 4169 | 3 |
| Frage 1 (Wie spät ist es?) backendMs Summe | 1347 | 1295 | 1795 | 3 |
| Frage 1 (Wie spät ist es?) backendMs Anzahl | 1 | 1 | 1 | 3 |
| Frage 1 (Wie spät ist es?) Token ein | 7042 | 7042 | 7042 | 3 |
| Frage 1 (Wie spät ist es?) Token aus | 90 | 90 | 90 | 3 |
| Frage 1 (Wie spät ist es?) ohne Antwort | Anzahl 0 von 3 | - | - | 3 |
| Frage 1 (Wie spät ist es?) Frage zerlegt | Anzahl 0 von 3 | - | - | 3 |
| Frage 1 (Wie spät ist es?) Werkzeug web_search ms | 467 | 456 | 771 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) firstAudioMs | 2057 | 2048 | 2061 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) answerMs | 4951 | 4854 | 5043 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) backendMs Summe | 1826 | 1586 | 1840 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) backendMs Anzahl | 2 | 2 | 2 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Token ein | 14278 | 14278 | 14294 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Token aus | 76 | 76 | 90 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) ohne Antwort | Anzahl 0 von 3 | - | - | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Frage zerlegt | Anzahl 0 von 3 | - | - | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Werkzeug ha_search ms | 427 | 356 | 495 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) firstAudioMs | 1941 | 1636 | 2044 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) answerMs | 5533 | 5436 | 5536 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) backendMs Summe | 3210 | 2676 | 3221 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) backendMs Anzahl | 1 | 1 | 1 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Token ein | 7045 | 7045 | 7045 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Token aus | 338 | 290 | 347 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) ohne Antwort | Anzahl 0 von 3 | - | - | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Frage zerlegt | Anzahl 0 von 3 | - | - | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Werkzeug web_search ms | 1304 | 783 | 1319 | 3 |

Berechnete Sekunden aller Gespräche: 104; Wanduhr: 150.4 s. Alle neun Antworten kamen an, keine Frage wurde zerlegt (0 von 9). Neu gefahren, nachdem die Auswertung Werte über alle Runden eines Gesprächs bildet; der frühere Lauf 2 (Beobachtung unten) ist ersetzt.

### Lauf 3: `LIVE_WARM=0 node scripts/bench.ts --env .env.preview --runs 3 --szenario aufbau` (Gegenprobe ohne Bereitschafts-Socket)

| Messwert | Median | Minimum | Maximum | Anzahl |
|---|---|---|---|---|
| Aufbau openMs | 626 | 612 | 780 | 3 |
| Aufbau setupMs | 1159 | 1004 | 1324 | 3 |
| Aufbau firstOutputMs | 2026 | 1969 | 2291 | 3 |
| Aufbau outRmsDb | -24.7 | -25 | -22.1 | 3 |
| Aufbau outPeakDb | -12.8 | -13.6 | -10.8 | 3 |

Berechnete Sekunden aller Gespräche: 8; Wanduhr: 20.2 s.

### Vergleich Vorher / Nachher (Median in ms, je n=3 außer angegeben)

„Vorher“ lief mit `gpt-6-sol` ohne `--effort` (Standard-Stufe des Modells), „Nachher“ mit Stufe low.

| Messwert | Vorher | Nachher `gpt-6-sol` | Nachher `gpt-6-luna` | Nachher ohne Bereitschafts-Socket |
|---|---|---|---|---|
| Aufbau openMs | 610 | 0 | 0 | 626 |
| Aufbau setupMs | 1002 | 582 | 505 | 1159 |
| Aufbau firstOutputMs | 1901 | 1549 | 1472 | 2026 |
| Frage 1 firstAudioMs | 2082 | 2180 | 2074 | – |
| Frage 1 answerMs | 4378 | 3076 | 3773 | – |
| Frage 1 backendMs Summe | 1722 | 967 | 1347 | – |
| Frage 2 firstAudioMs | 2359 | 2268 | 2057 | – |
| Frage 2 answerMs | 5452 | 4760 | 4951 | – |
| Frage 2 backendMs Summe | 1788 | 1877 | 1826 | – |
| Frage 3 firstAudioMs | 2248 | 2041 | 1941 | – |
| Frage 3 answerMs | 5244 | 5041 | 5533 | – |
| Frage 3 backendMs Summe | 2325 | 2195 | 3210 | – |

Berechnete Sekunden: Vorher 95, `gpt-6-sol` 85, `gpt-6-luna` 104, ohne Socket 8 (nur Aufbau). Mit drei Durchgängen je Messwert sind das Stichproben, keine Statistik.

Was die Zahlen zeigen: Der Bereitschafts-Socket entfernt `openMs` (0 gegen 606–644 vorher und 612–780 in der Gegenprobe ohne Socket). `setupMs` und `firstOutputMs` sinken im Median (1002 auf 582, 1901 auf 1549), die Spannen überlappen aber (setupMs nachher 403–990, vorher 987–1035; firstOutputMs nachher 1470–1952, vorher 1869–1955). Bei den Antwortzeiten der Fragen ist „Nachher“ nicht belegt schneller: Die Mediane von `answerMs` liegen bei `gpt-6-sol` niedriger (3076, 4760, 5041 gegen 4378, 5452, 5244), die Spannen überlappen jedoch in allen drei Fragen (z. B. Frage 1: 2562–4675 nachher, 3670–4480 vorher). `firstAudioMs` ist bei Frage 1 im Median sogar etwas höher (2180 gegen 2082; 1968–2577 gegen 2075–2084), bei Fragen 2 und 3 niedriger, ebenfalls innerhalb der Streuung. Eine Verbesserung der Antwortzeiten lässt sich daraus nicht behaupten.

### Zwischenspeicher für HA-Entitäten: gemessen, nicht gebaut

Ein Zwischenspeicher für `ha_search` (T05) wurde gebaut, gemessen und wieder zurückgenommen (Revert fd1267f), weil er nicht schneller ist. Direktmessung am echten ha-mcp, Median aus 6 Durchgängen, Domain light mit 35 Entitäten: Suche mit Domain und query (alter Weg) 352 ms; Liste der Domain (limit 200) 347 ms, mit `state` 345 ms; `ha_get_state` mit 35 IDs 480 ms, mit 1 ID 49 ms. Der Zwischenspeicher brauchte kalt zwei Aufrufe (ca. 830 ms statt 352 ms; im damaligen Messlauf `ha_search` 876 ms statt 352 ms) und warm für eine ganze Domain 480 ms statt 352 ms; schneller wäre er nur warm bei wenigen Treffern. Die Suche ohne Domain dauert 3–5 s (gemessen 2804–5290 ms), weil ha-mcp dann auch Automationen und Skripte durchsucht. In der Prod-Mess-DB (13.–21.12.2026) liegen 51 Suchen vor: 34 unter 600 ms, 14 zwischen 600 und 1500 ms, 3 ab 3 s; diese 3 machen die Hälfte der gesamten Suchzeit aus (25,1 von 49,9 s). Die `ha_search`-Werte in Lauf 1 (353–448 ms) und Lauf 2 (356–495 ms) entsprechen wieder dem alten Weg (Vorher 348–397 ms).

## Empfehlung

`gpt-6-sol` mit Stufe low bleibt das Backend-Modell; für `gpt-6-luna` fehlt ein Beleg. Herangezogen sind nur Messwerte des Backends (je n=3, Median und Spanne von `backendMs` Summe): Bei Frage 1 (Zeitfrage) war `gpt-6-sol` niedriger (967, 834–1119) als `gpt-6-luna` (1347, 1295–1795), die Spannen überlappen nicht; `gpt-6-luna` rief dort in 3 von 3 Durchgängen `web_search` auf, `gpt-6-sol` in keinem. Bei Frage 3 (Wetter) ebenso (2195, 1970–2684 gegen 3210, 2676–3221), dort überlappen die Spannen knapp. Bei Frage 2 liegen beide gleich (1877, 1602–1886 gegen 1826, 1586–1840), also innerhalb der Streuung. Mehr Ausgabe-Token bei `gpt-6-luna` in Frage 3 (338 gegen 201) passt zur längeren Zeit. Mit n=3 je Messwert ist das ein Hinweis, kein Beweis; ein Vorteil für `gpt-6-luna` zeigt sich in keiner Frage. In Prod ist `gpt-6-sol` in den Einstellungen gewählt und bleibt es; der Standard für neue Installationen (`gpt-6-luna`) ist unverändert.

### Beobachtung: Frage in mehrere Runden zerlegt

Im früheren Lauf mit `gpt-6-luna` (und im Lauf davor ebenfalls) wurde die Wetter-Frage in 2 von 3 Durchgängen in mehrere Runden zerlegt (Nutzer-Transkript „Wie wird das Wetter morgen in“ / „Berlin“ / „?“), weil das Live-Modell schon sprach, bevor das Transkript der Frage vollständig war. Die Antwort kam trotzdem; der Messlauf hatte sie nur der falschen Runde zugeordnet und meldete deshalb fälschlich „ohne Antwort“ und `backendMs` Anzahl 0. Die Auswertung bildet seither die Werte über alle Runden eines Gesprächs. Im neuen Lauf 2 wurde keine Frage zerlegt (0 von 9) und keine blieb ohne Antwort (0 von 9); das Zerlegen tritt also nicht in jedem Lauf auf. Lauf 1 lief vor dieser Auswertung, dort kamen alle neun Antworten an.
