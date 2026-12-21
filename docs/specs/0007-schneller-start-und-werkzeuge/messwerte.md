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
- Zeiten in ms, Pegel in dBFS; Werkzeugzeilen nur, wo das Werkzeug lief; „ohne Antwort“ zählt Gespräche mit `answerMs` null.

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
| Aufbau setupMs | 406 | 401 | 415 | 3 |
| Aufbau firstOutputMs | 1474 | 1368 | 1482 | 3 |
| Aufbau outRmsDb | -23.6 | -24.8 | -21.3 | 3 |
| Aufbau outPeakDb | -10.4 | -12.7 | -8.3 | 3 |
| Frage 1 (Wie spät ist es?) firstAudioMs | 2272 | 2185 | 2368 | 3 |
| Frage 1 (Wie spät ist es?) answerMs | 4579 | 2867 | 5067 | 3 |
| Frage 1 (Wie spät ist es?) backendMs Summe | 1629 | 1330 | 2260 | 3 |
| Frage 1 (Wie spät ist es?) backendMs Anzahl | 1 | 1 | 1 | 3 |
| Frage 1 (Wie spät ist es?) Token ein | 7042 | 7042 | 7043 | 3 |
| Frage 1 (Wie spät ist es?) Token aus | 90 | 64 | 90 | 3 |
| Frage 1 (Wie spät ist es?) ohne Antwort | Anzahl 0 von 3 | - | - | 3 |
| Frage 1 (Wie spät ist es?) Werkzeug web_search ms | 979 | 778 | 1180 | 2 |
| Frage 2 (Ist das Licht in der Küche an?) firstAudioMs | 2258 | 2169 | 2260 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) answerMs | 5050 | 4658 | 6254 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) backendMs Summe | 1931 | 1678 | 2887 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) backendMs Anzahl | 2 | 2 | 2 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Token ein | 14275 | 14255 | 14282 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Token aus | 71 | 53 | 83 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) ohne Antwort | Anzahl 0 von 3 | - | - | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Werkzeug ha_search ms | 354 | 349 | 402 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) firstAudioMs | 2142 | 2142 | 2142 | 1 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) answerMs | 4842 | 4842 | 4842 | 1 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) backendMs Summe | 2024 | 2024 | 2024 | 1 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) backendMs Anzahl | 0 | 0 | 1 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Token ein | 7045 | 7045 | 7045 | 1 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Token aus | 161 | 161 | 161 | 1 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) ohne Antwort | Anzahl 2 von 3 | - | - | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Werkzeug web_search ms | 836 | 836 | 836 | 1 |

Berechnete Sekunden aller Gespräche: 103; Wanduhr: 149.9 s. Frage 3 blieb in zwei von drei Durchgängen ohne Antwort (`answerMs` null, `backendMs` Anzahl 0, Ende=stop, kein API-Fehler), darum Anzahl 1 bzw. 2 bei Frage 3. Bei Frage 1 rief `gpt-6-luna` in zwei von drei Durchgängen `web_search` auf.

### Lauf 3: `LIVE_WARM=0 node scripts/bench.ts --env .env.preview --runs 3 --szenario aufbau` (Gegenprobe ohne Bereitschafts-Socket)

| Messwert | Median | Minimum | Maximum | Anzahl |
|---|---|---|---|---|
| Aufbau openMs | 626 | 612 | 780 | 3 |
| Aufbau setupMs | 1159 | 1004 | 1324 | 3 |
| Aufbau firstOutputMs | 2026 | 1969 | 2291 | 3 |
| Aufbau outRmsDb | -24.7 | -25 | -22.1 | 3 |
| Aufbau outPeakDb | -12.8 | -13.6 | -10.8 | 3 |

Berechnete Sekunden aller Gespräche: 8; Wanduhr: 20.2 s.

### Vergleich Vorher / Nachher (Median in ms, Stufe low, je n=3 außer angegeben)

| Messwert | Vorher | Nachher `gpt-6-sol` | Nachher `gpt-6-luna` | Nachher ohne Bereitschafts-Socket |
|---|---|---|---|---|
| Aufbau openMs | 610 | 0 | 0 | 626 |
| Aufbau setupMs | 1002 | 582 | 406 | 1159 |
| Aufbau firstOutputMs | 1901 | 1549 | 1474 | 2026 |
| Frage 1 firstAudioMs | 2082 | 2180 | 2272 | – |
| Frage 1 answerMs | 4378 | 3076 | 4579 | – |
| Frage 1 backendMs Summe | 1722 | 967 | 1629 | – |
| Frage 2 firstAudioMs | 2359 | 2268 | 2258 | – |
| Frage 2 answerMs | 5452 | 4760 | 5050 | – |
| Frage 2 backendMs Summe | 1788 | 1877 | 1931 | – |
| Frage 3 firstAudioMs | 2248 | 2041 | 2142 (n=1) | – |
| Frage 3 answerMs | 5244 | 5041 | 4842 (n=1) | – |
| Frage 3 backendMs Summe | 2325 | 2195 | 2024 (n=1) | – |

Berechnete Sekunden: Vorher 95, `gpt-6-sol` 85, `gpt-6-luna` 103, ohne Socket 8 (nur Aufbau). Mit drei Durchgängen je Messwert sind das Stichproben, keine Statistik.

Was die Zahlen zeigen: Der Bereitschafts-Socket entfernt `openMs` (0 gegen 606–644 vorher und 612–780 in der Gegenprobe ohne Socket). `setupMs` und `firstOutputMs` sinken im Median (1002 auf 582, 1901 auf 1549), die Spannen überlappen aber (setupMs nachher 403–990, vorher 987–1035; firstOutputMs nachher 1470–1952, vorher 1869–1955). Bei den Antwortzeiten der Fragen ist „Nachher“ nicht belegt schneller: Die Mediane von `answerMs` liegen bei `gpt-6-sol` niedriger (3076, 4760, 5041 gegen 4378, 5452, 5244), die Spannen überlappen jedoch in allen drei Fragen (z. B. Frage 1: 2562–4675 nachher, 3670–4480 vorher). `firstAudioMs` ist bei Frage 1 im Median sogar etwas höher (2180 gegen 2082; 1968–2577 gegen 2075–2084), bei Fragen 2 und 3 niedriger, ebenfalls innerhalb der Streuung. Eine Verbesserung der Antwortzeiten lässt sich daraus nicht behaupten.

### Zwischenspeicher für HA-Entitäten: gemessen, nicht gebaut

Ein Zwischenspeicher für `ha_search` (T05) wurde gebaut, gemessen und wieder zurückgenommen (Revert fd1267f), weil er nicht schneller ist. Direktmessung am echten ha-mcp, Median aus 6 Durchgängen, Domain light mit 35 Entitäten: Suche mit Domain und query (alter Weg) 352 ms; Liste der Domain (limit 200) 347 ms, mit `state` 345 ms; `ha_get_state` mit 35 IDs 480 ms, mit 1 ID 49 ms. Der Zwischenspeicher brauchte kalt zwei Aufrufe (ca. 830 ms statt 352 ms; im damaligen Messlauf `ha_search` 876 ms statt 352 ms) und warm für eine ganze Domain 480 ms statt 352 ms; schneller wäre er nur warm bei wenigen Treffern. Die Suche ohne Domain dauert 3–5 s (gemessen 2804–5290 ms), weil ha-mcp dann auch Automationen und Skripte durchsucht. In der Prod-Mess-DB (13.–21.12.2026) liegen 51 Suchen vor: 34 unter 600 ms, 14 zwischen 600 und 1500 ms, 3 ab 3 s; diese 3 machen die Hälfte der gesamten Suchzeit aus (25,1 von 49,9 s). Die `ha_search`-Werte in Lauf 1 und 2 (348–448 ms) entsprechen wieder dem alten Weg.

## Empfehlung

`gpt-6-sol` mit Stufe low bleibt das Backend-Modell; ein Beleg für `gpt-6-luna` fehlt. Herangezogen sind nur Messwerte des Backends (je n=3, bei Frage 3 für `gpt-6-luna` n=1): Bei Frage 1 (Zeitfrage) war `backendMs` Summe mit `gpt-6-sol` niedriger (967, Spanne 834–1119) als mit `gpt-6-luna` (1629, Spanne 1330–2260), und `gpt-6-luna` rief in zwei von drei Durchgängen unnötig `web_search` auf, `gpt-6-sol` in keinem. Bei Frage 2 (1877 gegen 1931; Spannen 1602–1886 und 1678–2887) und Frage 3 (2195 gegen 2024 bei nur einem Wert für `gpt-6-luna`) liegen die Unterschiede innerhalb der Streuung und sind kein Beleg für einen Modellunterschied. Die Token sind vergleichbar (Frage 1 Eingabe 7042 gegen 7042; Frage 2 15326 gegen 14275 bei 53 gegen 71 Ausgabe-Token), ohne Folgerung für die Zeit.

### Beobachtung: Gespräche ohne Antwort (nur `gpt-6-luna`, Frage 3, Durchgang 1 und 2)

In beiden Gesprächen war `backendMs` Anzahl 0, das Backend-Modell wurde also nicht aufgerufen; daraus folgt nichts über `gpt-6-luna`. Die Diagnosezeile zeigt, dass das Live-Modell selbst gesprochen hat, ohne zu delegieren: Durchgang 1 Runden Nutzer „Wie wird das Wetter morgen in“ / „Berlin“ / „?“, Assistent „Ich scha“ / „ue kurz“ / „nach dem Wetter in Berlin. Einen Moment, ich prüfe die Vorhersage. Morgen bleibt es in Berlin den ganzen“ (gekürzt in der Ausgabe); Durchgang 2 Nutzer „Wie wird das Wetter morgen in“ / „Berlin“, Assistent „Ich scha“ / „ue kurz nach. Ich prüfe die Vorhersage. Morgen wird es in Berlin überwiegend bewölkt bei etwa zwei bis fünf Grad, Regen ist aber unwahrscheinlich.“ Beide Enden: `stop`, `firstAudioMs` null. Auffällig ist, dass die Frage in mehrere Runden zerlegt wurde und das Live-Modell schon vor deren Ende zu sprechen begann; ob das mit dem Backend-Modell zusammenhängt, zeigen die Messwerte nicht (das Backend lief in diesen Gesprächen nicht). Beim Lauf mit `gpt-6-sol` kam keine Frage ohne Antwort vor (0 von 9); bei Lauf 2 Frage 1 und 2 ebenfalls nicht (0 von 6).
