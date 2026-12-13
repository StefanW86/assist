# Plan 2 – ReSpeaker XVF3800 mit ESPHome direkt an Assist

Stand: 13.12.2026 · Voraussetzung: Plan 1 ist umgesetzt, der Geräte-Endpunkt läuft

Dieser Plan ersetzt den früheren Plan „ReSpeaker flashen unter Windows“. Es wird keine fremde Firmware geflasht. Der ReSpeaker bleibt bei ESPHome und bekommt nur eine geänderte Konfiguration. Das Update läuft per WLAN.

## Ziel

Der ReSpeaker erkennt das Aktivierungswort selbst und spricht danach direkt im LAN per WebSocket mit Assist. Home Assistant ist am Sprachweg nicht beteiligt. Der Cloudflare-Tunnel ebenfalls nicht.

## Ausgangslage

- Auf dem Board läuft die ESPHome-Firmware für den ReSpeaker XVF3800 (Integration von formatBCE) als Sprachsatellit von Home Assistant.
- Der Audiochip XVF3800 hat die passende Firmware (I2S-Master, 48 kHz). Sie bleibt unverändert.

## Wer führt es aus

Dort, wo die ESPHome-Konfiguration des Geräts liegt: im ESPHome-Dashboard von Home Assistant oder mit der ESPHome-Kommandozeile (z. B. Docker-Image `esphome/esphome` auf dem Ubuntu-Server). Ein Windows-Rechner wird nur im Notfall für USB gebraucht.

## Schritt 1 – Sichern

1. Aktuelle YAML des Geräts und `secrets.yaml` kopieren.
2. Aktuelle ESPHome-Version und die Version der XVF3800-Firmware notieren (Entität „Firmware Version“).
3. Optional über USB den gesamten Flash sichern:
   `python -m esptool --port COMx --baud 921600 read_flash 0 ALL backup-esphome.bin`

## Schritt 2 – Token und Adresse

1. In Assist unter Einstellungen → Geräte ein Gerät „Küche“ anlegen und das Token erzeugen.
2. In `secrets.yaml` eintragen (nicht in die YAML des Geräts, nicht in den Chat):

```yaml
assist_ws_url: "ws://<LAN-IP-des-Servers>:8090/device/ws?token=<TOKEN>"
```

IP-Adresse verwenden, keinen Hostnamen. Dem Server im Router eine feste Adresse geben.

## Schritt 3 – Konfiguration ändern

Die Komponente kommt aus Stefans Fork. Auf einen festen Commit festlegen, nicht auf einen Zweig.

```yaml
external_components:
  - source: github://StefanW86/pipecat-homeassistant@<commit>
    components: [va_pipecat]

psram:

api:
  reboot_timeout: 0s        # kein Neustart, wenn Home Assistant nicht verbunden ist

wifi:
  reboot_timeout: 15min     # Neustart nur bei WLAN-Ausfall
  power_save_mode: none     # geringere Verzögerung im Tonweg

va_pipecat:
  id: assist_va
  auto_provision: false     # keine Bereitstellung über Home Assistant
  url: !secret assist_ws_url
  microphone:
    microphone: <id der verarbeiteten Mikrofonquelle>
    channels: 0
  speaker: <id des Lautsprechers>
  barge_in: true
  playback_buffer_size: 2MB

micro_wake_word:
  # Modelle und Mikrofon wie bisher
  on_wake_word_detected:
    - va_pipecat.start: assist_va
```

Dazu:

- Den bisherigen Block `voice_assistant:` und seine Automationen entfernen. Beides parallel auf demselben Aktivierungswort geht nicht. Wenn die Konfiguration die Pakete von formatBCE einbindet, das Paket `voice-assistant.yaml` weglassen und die Hardware-Pakete behalten.
- `auto_provision: false` braucht kein `api.custom_services`.
- Die LEDs über `on_phase` an die Phasen hängen (`idle`, `listening`, `thinking`, `speaking`, `thanks`), ersatzweise für die bisherigen Auslöser von `voice_assistant`.
- Taste am Board: kurzer Druck `va_pipecat.stop`, bei laufender Ausgabe `va_pipecat.interrupt`.
- Stummschalter und Lautstärke bleiben wie bisher.
- `on_error` und `on_repeated_failure` ins Log schreiben und per LED anzeigen.

Als Vorlage für genau dieses Board eignet sich `TheBToby/Respeaker-XVF3800-Pipecat` (Pakete `pipecat.yaml` und `pipecat-wake.yaml`). Nur als Referenz lesen, nicht ungeprüft übernehmen: Dort ist die automatische Bereitstellung über Home Assistant vorgesehen.

Zu prüfen beim Anpassen:

- Die Mikrofonquelle muss 16 kHz, 16 bit, mono liefern. Die Komponente prüft das beim Übersetzen.
- Der Lautsprecher muss PCM mit 24 kHz mono annehmen (ggf. Resampler im Lautsprecher-Pfad der vorhandenen Konfiguration).
- Mindestversion von ESPHome laut README der Komponente.

## Schritt 4 – Übersetzen und einspielen

1. Konfiguration prüfen: `esphome config <geraet>.yaml`
2. Übersetzen und per WLAN einspielen: `esphome run <geraet>.yaml --device <IP-des-Geräts>`
3. Der erste Bau dauert einige Minuten.

Schlägt das Update per WLAN fehl oder startet das Gerät nicht mehr: per USB an der Buchse des XIAO ESP32-S3 flashen. Wenn nötig die Boot-Taste beim Einstecken halten.

## Schritt 5 – Prüfen

1. Log ansehen: `esphome logs <geraet>.yaml --device <IP>`
   Erwartet: WLAN verbunden, WebSocket verbunden, `hello` empfangen mit Nachfrage-Fenster und Wiedergabepuffer.
2. In Assist unter „Test“ steht das Gerät als verbunden.
3. Aktivierungswort sprechen, dann „Was steht auf der Einkaufsliste?“. Erwartet: Phasen `listening` → `thinking` → `speaking`, Antwort aus dem Lautsprecher, Runde mit Latenz in der Testansicht.
4. Während der Antwort dazwischensprechen: Ausgabe stoppt sofort.
5. Nach der Antwort innerhalb von 6 Sekunden ohne Aktivierungswort nachfragen: Das Gespräch läuft weiter. Danach schweigen: Das Gerät geht auf `idle`, in der Testansicht von Assist ist die Sitzung beendet.
6. Die Antwort aus dem Lautsprecher darf keine neue Runde auslösen. Falls doch: `barge_in: false` als Zwischenlösung und die Echounterdrückung des XVF3800 prüfen.
7. Home Assistant stoppen oder das Gerät dort deaktivieren und 20 Minuten warten: Das Gerät darf nicht neu starten (`reboot_timeout: 0s`).

## Feinabstimmung für kurze Antwortzeiten

- Wiedergabepuffer: Assist gibt ihn im `hello` vor (Start 120 ms). Bei Aussetzern schrittweise erhöhen, sonst so lassen.
- `power_save_mode: none` beim WLAN beibehalten.
- Gerät nah am Zugangspunkt betreiben, 2,4 GHz mit gutem Empfang. RSSI im Log prüfen.
- Das Nachfrage-Fenster (Start 6 Sekunden) gibt Assist im `hello` vor. Danach beendet Assist die GPT-Live-Sitzung und das Gerät geht auf `idle`. Am Gerät ist dafür nichts einzustellen.

## Fehlerbilder

| Zeichen | Ursache | Abhilfe |
|---|---|---|
| WebSocket verbindet nicht | Falsche Adresse, Port nicht veröffentlicht, falsches Token | URL in `secrets.yaml`, `docker compose ps`, Token neu erzeugen |
| Verbindung bricht alle paar Minuten ab | WLAN-Stromsparmodus oder schwaches Signal | `power_save_mode: none`, Standort |
| Gerät startet alle 15 Minuten neu | `reboot_timeout` nicht gesetzt | `api: reboot_timeout: 0s` |
| Ton stottert | Puffer zu klein oder WLAN | Puffer in Assist erhöhen |
| Assistent hört sich selbst | Echo im Mikrofonweg | `barge_in: false`, Kanal und AEC-Einstellung des XVF3800 prüfen |
| Übersetzen scheitert an Mikrofon oder Lautsprecher | Format passt nicht | 16 kHz mono rein, 24 kHz mono raus, Resampler ergänzen |

## Rückweg

Die gesicherte YAML wieder einspielen (per WLAN oder USB). Der Sprachsatellit von Home Assistant läuft dann wie vorher. Der Audiochip bleibt in beiden Fällen unverändert.
