# Testumgebung

## Bekannte Fehlschläge
| Test | Gerät | seit | Ursache |
|---|---|---|---|
| `server/device/conversation.test.ts` › „Verabschiedung am Gerät › hartes Stopp-Wort, flush oder laufende Delegation: kein Auftrag, sofortiges Ende“: Timeout 5000 ms | – (Vitest) | 2026-12-14 | ungeklärt; nur in der Gesamtsuite unter Last, einzeln grün (Datei läuft allein ~76 s) |
