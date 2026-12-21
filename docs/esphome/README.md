# ReSpeaker XVF3800 an Assist

`respeaker-assist.yaml` verbindet den ReSpeaker per WebSocket direkt mit Assist. `respeaker-original.yaml` ist die Sicherung des Stands davor (Pipecat-Add-on in Home Assistant).

## Unterschiede zum Original
- `va_pipecat` aus `StefanW86/pipecat-homeassistant` mit festem Commit, `auto_provision: false`, Adresse aus `!secret assist_ws_url`.
- `api: reboot_timeout: 0s` (kein Neustart ohne Home Assistant), `wifi: reboot_timeout: 15min`; `api.custom_services` entfällt.
- Sprachbereit wird das Gerät bei WLAN-Verbindung (Skript `va_ready`), nicht erst, wenn Home Assistant verbunden ist. Die LEDs zeigen „keine Verbindung“, wenn Assist fehlt; Home Assistant spielt dafür keine Rolle.
- `on_repeated_failure` schreibt ins Log und zeigt die Fehler-LED.
- `on_ring`: Assist klingelt Timer und Wecker per `{"type":"ring"}` (optional mit `url` einer Tondatei: FLAC, MP3, WAV). Ohne `url` spielt der eingebaute Ton, mit `url` die Datei in Schleife; läuft 3 s nach dem Start keine Wiedergabe, klingelt der eingebaute Ton. LEDs, „Stop“ und 15 min wie bisher, auch ohne Home Assistant.
- Umbenannt: `voice_assistant_phase` → `va_phase`, `control_leds_voice_assistant_*` → `control_leds_va_*`.
- Lautstärke-Skala: Der Media Player hat `volume_min: 60%`, `volume_max: 100%`. 0 % ist stumm, 1 % ≈ −25 dB, 100 % = 0 dB; jeder Wert ab 1 % ist hörbar. Der DAC `aic3104` regelt allein die Lautstärke, auch die der Stimme: `va_pipecat` bleibt auf 1.0, kein `va_pipecat.set_volume` mehr.
- Integration `formatBCE/Respeaker-ESPHome-integration` 2026.12.5 (vorher 2026.11.1) mit XVF3800-Firmware 1.1.0; das Gerät spielt sie beim ersten Start nach dem Flashen selbst ein.
- „Output gain“ (0–6 dB, Standard 0, Kategorie Konfiguration) hebt den analogen Ausgang des DAC an; 0 lässt die Pegel der Firmware. Der eingebaute Verstärker verzerrt über etwa 2,5–3 W: nur schrittweise anheben.
- Das Wecken (`va_pipecat.start`) geschieht vor dem Aktivierungston; das Mikrofon ist während des Tons schon offen (kein Warten auf das Tonende, keine 400 ms Pause).
- Unverändert: Hardware, Mikrofon- und Lautsprecherweg, Aktivierungswörter, Stummschalter, Wecker.

Das Board hat in dieser Konfiguration keine frei belegbare Taste. Abbrechen geht mit dem Wort „Stop“ während der Antwort oder über die Aktionen `start_va` / `stop_va` in Home Assistant.

## 1. Sichern
1. YAML des Geräts liegt als `respeaker-original.yaml` hier; `secrets.yaml` des Dashboards getrennt sichern.
2. Notieren: ESPHome-Version (geprüft mit 2026.11.3), Entität „Firmware Version“ des XVF3800 (Soll 1.0.9).
3. Optional den ganzen Flash per USB sichern: `python -m esptool --port COMx --baud 921600 read_flash 0 ALL backup-esphome.bin`

## 2. Adresse eintragen
In Assist unter Einstellungen → Geräte „Küche“ anlegen. Die angezeigte Adresse in die `secrets.yaml` des ESPHome-Dashboards:

```yaml
assist_ws_url: "ws://<IP>:<Port>/device/ws?token=<TOKEN>"
```

IP-Adresse statt Hostname. Nicht in die YAML des Geräts, nicht ins Repo.

## 3. Übertragen und einspielen
1. Im ESPHome-Dashboard das Gerät öffnen (Edit) und den Inhalt durch `respeaker-assist.yaml` ersetzen. Gerätename und `!secret`-Namen sind gleich geblieben.
2. „Validate“, dann „Install“ → „Wirelessly“. Der erste Bau dauert einige Minuten.
3. Das Pipecat-Add-on in Home Assistant braucht das Gerät danach nicht mehr.

**USB-Notweg:** Schlägt das Einspielen per WLAN fehl oder startet das Gerät nicht: per USB an der Buchse des XIAO ESP32-S3 („Install“ → „Plug into this computer“), wenn nötig die Boot-Taste beim Einstecken halten.

## 4. Prüfliste
1. Log: WLAN verbunden, WebSocket verbunden, `hello` empfangen.
2. Assist → Test: Gerät „Küche“ verbunden.
3. Aktivierungswort, „Was steht auf der Einkaufsliste?“: LEDs `listening` → `thinking` → `speaking`, Antwort aus dem Lautsprecher, Runde mit Latenz auf der Testseite.
4. Dazwischensprechen stoppt die Ausgabe.
5. Nachfrage innerhalb von 6 s ohne Aktivierungswort läuft weiter; nach Schweigen `idle`, Sitzung auf der Testseite beendet.
6. Die Antwort löst keine neue Runde aus (sonst `barge_in: false` und Echounterdrückung prüfen).
7. Home Assistant 20 min getrennt: kein Neustart des Geräts.
8. „Setz Milch auf die Einkaufsliste“ landet ohne Rückfrage in MyPantry.
9. „Timer 1 Minute“ klingelt nach einer Minute, „Stop“ beendet es.
10. Klingeln funktioniert auch bei getrenntem Home Assistant.
11. Eigener Ton je Format (FLAC, MP3, WAV) wird in Schleife gespielt.
12. Ton nicht erreichbar bzw. Datei defekt: nach 3 s klingelt der eingebaute Ton.
13. Aktivierungston löst keine eigene Runde aus; sonst Schalter „Wake sound“ aus.

## Fehlerbilder
| Zeichen | Ursache | Abhilfe |
|---|---|---|
| WebSocket verbindet nicht | Adresse, Port oder Token falsch | `assist_ws_url` prüfen, `docker compose ps` in `~/assist`, Token neu erzeugen |
| Verbindung bricht alle paar Minuten ab | schwaches WLAN | Standort, RSSI im Log |
| Gerät startet alle 15 min neu | WLAN fehlt | WLAN prüfen (`api.reboot_timeout` ist 0s) |
| Ton stottert | Puffer zu klein oder WLAN | Wiedergabepuffer in Assist erhöhen |
| Assistent hört sich selbst | Echo im Mikrofonweg | `barge_in: false`, „DSP route“ prüfen |
| Übersetzen scheitert an Mikrofon oder Lautsprecher | Format passt nicht | 16 kHz mono rein, 24 kHz mono raus über `va_resampling_speaker` |

## Rückweg
`respeaker-original.yaml` im Dashboard wieder einsetzen und einspielen (WLAN oder USB). Das Gerät hängt dann wieder am Pipecat-Add-on. Der Audiochip bleibt in beiden Fällen unverändert.

## Prüfen ohne Gerät
`secrets.yaml` mit Dummy-Werten in diesen Ordner legen (ist ignoriert: `wifi_ssid`, `wifi_password`, `ota_password`, `assist_ws_url`), dann:

```sh
docker run --rm -v "$PWD/docs/esphome":/config esphome/esphome:2026.11.3 config respeaker-assist.yaml
docker run --rm -v "$PWD/docs/esphome":/config -v esphome-cache:/cache esphome/esphome:2026.11.3 compile respeaker-assist.yaml
```
