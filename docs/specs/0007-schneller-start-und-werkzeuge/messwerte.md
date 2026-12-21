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

Berechnete Sekunden aller Gespräche: 95 (Wanduhr 147,2 s).

## Nachher

- Commit: 4511000 (Stand nach T06; Doku dieser Aufgabe ohne Code)
- Datum: 2026-12-21, Live-Modell `gpt-live-1.2`, `.env.preview` mit `LIVE_WARM=1`
- Zeiten in ms, Pegel in dBFS; Werkzeugzeilen nur, wo das Werkzeug lief.

### Lauf 1: `node scripts/bench.ts --env .env.preview --runs 3 --szenario alle --backend gpt-6-sol --effort low`

| Messwert | Median | Minimum | Maximum | Anzahl |
|---|---|---|---|---|
| Aufbau openMs | 0 | 0 | 0 | 3 |
| Aufbau setupMs | 471 | 375 | 767 | 3 |
| Aufbau firstOutputMs | 1438 | 1242 | 1834 | 3 |
| Aufbau outRmsDb | -24.6 | -24.9 | -23.8 | 3 |
| Aufbau outPeakDb | -10.9 | -11.9 | -10.8 | 3 |
| Frage 1 (Wie spät ist es?) firstAudioMs | 2571 | 2469 | 2581 | 3 |
| Frage 1 (Wie spät ist es?) answerMs | 4365 | 3077 | 4565 | 3 |
| Frage 1 (Wie spät ist es?) backendMs Summe | 1338 | 929 | 1403 | 3 |
| Frage 1 (Wie spät ist es?) backendMs Anzahl | 1 | 1 | 1 | 3 |
| Frage 1 (Wie spät ist es?) Token ein | 7043 | 7042 | 7043 | 3 |
| Frage 1 (Wie spät ist es?) Token aus | 31 | 12 | 33 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) firstAudioMs | 2065 | 1956 | 2364 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) answerMs | 5560 | 5551 | 7858 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) backendMs Summe | 1930 | 1885 | 3794 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) backendMs Anzahl | 2 | 2 | 2 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Token ein | 15327 | 15327 | 15329 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Token aus | 53 | 53 | 54 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Werkzeug ha_search ms | 876 | 874 | 901 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) firstAudioMs | 2130 | 2033 | 2333 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) answerMs | 5133 | 4828 | 5334 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) backendMs Summe | 2179 | 2120 | 2457 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) backendMs Anzahl | 1 | 1 | 1 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Token ein | 7045 | 7045 | 7045 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Token aus | 202 | 198 | 203 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Werkzeug web_search ms | 794 | 763 | 1194 | 3 |

Berechnete Sekunden aller Gespräche: 111; Wanduhr: 158.8 s. Alle neun Antworten kamen an.

### Lauf 2: `node scripts/bench.ts --env .env.preview --runs 3 --szenario alle --backend gpt-6-luna --effort low`

| Messwert | Median | Minimum | Maximum | Anzahl |
|---|---|---|---|---|
| Aufbau openMs | 0 | 0 | 0 | 3 |
| Aufbau setupMs | 503 | 366 | 1586 | 3 |
| Aufbau firstOutputMs | 1470 | 1433 | 2553 | 3 |
| Aufbau outRmsDb | -24.9 | -25.8 | -24.9 | 3 |
| Aufbau outPeakDb | -12.6 | -13.8 | -12.4 | 3 |
| Frage 1 (Wie spät ist es?) firstAudioMs | 2083 | 2080 | 2659 | 3 |
| Frage 1 (Wie spät ist es?) answerMs | 3982 | 3763 | 4857 | 3 |
| Frage 1 (Wie spät ist es?) backendMs Summe | 1225 | 1190 | 1506 | 3 |
| Frage 1 (Wie spät ist es?) backendMs Anzahl | 1 | 1 | 1 | 3 |
| Frage 1 (Wie spät ist es?) Token ein | 7043 | 7042 | 7043 | 3 |
| Frage 1 (Wie spät ist es?) Token aus | 90 | 63 | 90 | 3 |
| Frage 1 (Wie spät ist es?) Werkzeug web_search ms | 503.5 | 413 | 594 | 2 |
| Frage 2 (Ist das Licht in der Küche an?) firstAudioMs | 2266 | 2248 | 2333 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) answerMs | 5441 | 5027 | 6059 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) backendMs Summe | 1964 | 1678 | 2658 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) backendMs Anzahl | 2 | 2 | 2 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Token ein | 14282 | 14277 | 14287 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Token aus | 80 | 73 | 85 | 3 |
| Frage 2 (Ist das Licht in der Küche an?) Werkzeug ha_search ms | 447 | 427 | 501 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) firstAudioMs | 1795.5 | 1242 | 2349 | 2 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) answerMs | 4946 | 4946 | 4946 | 1 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) backendMs Summe | 1916 | 1916 | 1916 | 1 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) backendMs Anzahl | 0 | 0 | 1 | 3 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Token ein | 7046 | 7046 | 7046 | 1 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Token aus | 224 | 224 | 224 | 1 |
| Frage 3 (Wie wird das Wetter morgen in Berlin?) Werkzeug web_search ms | 655 | 655 | 655 | 1 |

Berechnete Sekunden aller Gespräche: 97; Wanduhr: 144.2 s. Frage 3 blieb in zwei von drei Durchgängen ohne Antwort (`answerMs` null, `backendMs` Anzahl 0; kein API-Fehler, Ende=stop), darum Anzahl 1 bzw. 2. Bei Frage 1 rief `gpt-6-luna` in zwei von drei Durchgängen `web_search` auf (Zeitfrage).

### Lauf 3: `LIVE_WARM=0 node scripts/bench.ts --env .env.preview --runs 3 --szenario aufbau` (Gegenprobe ohne Bereitschafts-Socket)

| Messwert | Median | Minimum | Maximum | Anzahl |
|---|---|---|---|---|
| Aufbau openMs | 626 | 612 | 780 | 3 |
| Aufbau setupMs | 1159 | 1004 | 1324 | 3 |
| Aufbau firstOutputMs | 2026 | 1969 | 2291 | 3 |
| Aufbau outRmsDb | -24.7 | -25 | -22.1 | 3 |
| Aufbau outPeakDb | -12.8 | -13.6 | -10.8 | 3 |

Berechnete Sekunden aller Gespräche: 8; Wanduhr: 20.2 s.

### Vergleich Vorher / Nachher (Median in ms, `gpt-6-sol`, Stufe low)

| Messwert | Vorher | Nachher `gpt-6-sol` | Nachher `gpt-6-luna` | Nachher ohne Bereitschafts-Socket |
|---|---|---|---|---|
| Aufbau openMs | 610 | 0 | 0 | 626 |
| Aufbau setupMs | 1002 | 471 | 503 | 1159 |
| Aufbau firstOutputMs | 1901 | 1438 | 1470 | 2026 |
| Frage 1 firstAudioMs | 2082 | 2571 | 2083 | – |
| Frage 1 answerMs | 4378 | 4365 | 3982 | – |
| Frage 1 backendMs Summe | 1722 | 1338 | 1225 | – |
| Frage 2 firstAudioMs | 2359 | 2065 | 2266 | – |
| Frage 2 answerMs | 5452 | 5560 | 5441 | – |
| Frage 2 backendMs Summe | 1788 | 1930 | 1964 | – |
| Frage 3 firstAudioMs | 2248 | 2130 | 1795.5 (n=2) | – |
| Frage 3 answerMs | 5244 | 5133 | 4946 (n=1) | – |
| Frage 3 backendMs Summe | 2325 | 2179 | 1916 (n=1) | – |

Berechnete Sekunden: Vorher 95, `gpt-6-sol` 111, `gpt-6-luna` 97, ohne Socket 8 (nur Aufbau).

## Empfehlung

`gpt-6-sol` mit Stufe low bleibt das Backend-Modell: Alle neun Antworten kamen an, `gpt-6-luna` ließ Frage 3 in zwei von drei Durchgängen unbeantwortet und nutzte bei Frage 1 unnötig `web_search` (Lauf 2). Der Zeitvorteil von `gpt-6-luna` ist gering (`backendMs` Summe Frage 1: 1225 gegen 1338, Frage 3: 1916 gegen 2179 mit nur einem Wert), bei Frage 2 ist es mit 1964 gegen 1930 nicht schneller. Der Bereitschafts-Socket wirkt: `openMs` 0 statt 626 (Gegenprobe) und `firstOutputMs` 1438 statt 2026.
