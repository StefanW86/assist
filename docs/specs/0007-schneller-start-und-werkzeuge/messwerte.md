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
