# 0003 – Spec: ReSpeaker XVF3800 mit ESPHome direkt an Assist

- **Status:** In Progress · **Datum:** 2026-12-13
- **Quelle:** [Plan 0003](../plans/0003-respeaker-esphome-an-assist.md) · **Fortschritt:** [tasks.json](0003-respeaker-esphome-an-assist.tasks.json)
- **Größe:** klein (2 Aufgaben, keine App-Schicht) → eine Session
- **Umsetzung:** Skill `stefan:implement`, Branch `feature/0003-respeaker-esphome-an-assist` von `main`. Voraussetzung: Spec 0002 ist in Prod.
- **Vorab vom Nutzer:**
  - Aktuelle YAML des ReSpeakers aus dem ESPHome-Dashboard nach `docs/esphome/respeaker-original.yaml` legen (ohne Geheimnisse; `!secret`-Verweise bleiben). ESPHome-Version des Dashboards und „Firmware Version“ des XVF3800 nennen.
  - In Assist (Einstellungen → Geräte) „Küche“ anlegen und die angezeigte Adresse als `assist_ws_url` in die `secrets.yaml` des Dashboards eintragen. Nicht in den Chat, nicht ins Repo.
  - Einspielen und Prüfen am Gerät (T02) macht der Nutzer im ESPHome-Dashboard.

## 1. Umfang
Der ReSpeaker bleibt bei ESPHome und bekommt eine geänderte Konfiguration: Die Komponente `va_pipecat` ersetzt `voice_assistant` und verbindet sich per WebSocket mit Assist. Geliefert wird die fertige YAML im Repo samt Prüfliste; Claude prüft sie mit dem ESPHome-Docker-Image, der Nutzer überträgt sie ins Dashboard.

**Nicht im Umfang:** Firmware des XVF3800, fremde Firmware, Einspielen durch Claude, Änderungen an Assist, automatische Bereitstellung über Home Assistant.
**Bewusst akzeptierte Risiken:** Token steht in `secrets.yaml` des Dashboards; `ws://` ohne TLS im LAN.

## 2. Stack, Zielsysteme, Struktur
- **Zielsystem:** Seeed ReSpeaker XVF3800 mit XIAO ESP32-S3, ESPHome (ESP-IDF), Konfiguration im ESPHome-Dashboard von Home Assistant.
- **Komponente:** `github://StefanW86/pipecat-homeassistant@c4e2db535fd7cd94daa2c43336847f7de9db539c`, `components: [va_pipecat]` (fester Commit). Sie nennt keine Mindestversion von ESPHome: Maßstab ist das Übersetzen mit der Version des Dashboards.
- **Struktur:** `docs/esphome/respeaker-original.yaml` (Sicherung, vom Nutzer), `docs/esphome/respeaker-assist.yaml` (neu), `docs/esphome/README.md` (Einspielen, Prüfliste, Rückweg).

| Zweck | Befehl |
|---|---|
| Prüfen | `docker run --rm -v "$PWD/docs/esphome":/config esphome/esphome:<version> config respeaker-assist.yaml` |
| Übersetzen (E2E) | `docker run --rm -v "$PWD/docs/esphome":/config -v esphome-cache:/cache esphome/esphome:<version> compile respeaker-assist.yaml` |

Für beide Befehle liegt eine `docs/esphome/secrets.yaml` mit Dummy-Werten bereit (in `.gitignore`, wird nicht eingecheckt).

## 4. Schnittstellen
Verhalten der Komponente (belegt am Code des Commits oben):
- Optionen: `url` (`ws://…`, Pflicht bei `auto_provision: false`), `auto_provision` (Standard `true`, bräuchte `api.custom_services`), `microphone` (Quelle mit 16 Bit, 1 Kanal, 16 kHz; wird beim Übersetzen geprüft), `speaker` (bekommt 24 kHz, 16 Bit, mono; muss das abspielen oder umrechnen und `has_buffered_data()` liefern), `barge_in` (Standard `true`), `playback_buffer_size` (64 kB–4 MB, PSRAM).
- Trigger: `on_phase(phase)` mit `idle` | `listening` | `thinking` | `speaking` | `thanks`, `on_error(code, message)`, `on_repeated_failure`. Aktionen: `va_pipecat.start`, `.stop`, `.interrupt`. Bedingung `va_pipecat.connected`.
- Abhängigkeiten: `api`, `network`, `microphone`, `speaker`, `psram`; nur ESP-IDF.
- Das Gerät verbindet sich selbst neu (1/2/5/10 s). Nachfrage-Fenster und Wiedergabepuffer gibt Assist im `hello` vor.

## 5. Anforderungen
- **REQ-01** `external_components` bindet `va_pipecat` aus dem Fork mit festem Commit ein; `psram:` ist gesetzt.
- **REQ-02** `va_pipecat`: `auto_provision: false`, `url: !secret assist_ws_url`, verarbeitete Mikrofonquelle (16 kHz, mono, `channels: 0`), Lautsprecher der bestehenden Konfiguration (mit Resampler, falls er 24 kHz nicht direkt annimmt), `barge_in: true`, `playback_buffer_size: 2MB`.
- **REQ-03** `micro_wake_word` bleibt mit Modellen und Mikrofon wie bisher; `on_wake_word_detected` ruft `va_pipecat.start`.
- **REQ-04** Der Block `voice_assistant:` samt Automationen entfällt (bei Paketen von formatBCE: `voice-assistant.yaml` weglassen, Hardware-Pakete behalten). Kein verbleibender Verweis auf `voice_assistant`.
- **REQ-05** `api: reboot_timeout: 0s`, `wifi: reboot_timeout: 15min`, `power_save_mode: none`.
- **REQ-06** LEDs hängen per `on_phase` an allen fünf Phasen und ersetzen die bisherigen Auslöser von `voice_assistant`; `on_error` und `on_repeated_failure` schreiben ins Log und zeigen die Fehler-LED.
- **REQ-07** Taste: kurzer Druck `va_pipecat.stop`, bei laufender Ausgabe `va_pipecat.interrupt`. Stummschalter und Lautstärke bleiben wie bisher.
- **REQ-08** Die YAML enthält kein Token und keine Adresse; nur `!secret`.
- **REQ-09** `docs/esphome/README.md` beschreibt: Sichern (YAML, Versionen, optional Flash per `esptool`), Übertragen ins Dashboard, Einspielen per WLAN, USB-Notweg, Prüfliste (Plan Schritt 5, Punkte 1–7), Fehlerbilder, Rückweg.

## 7. Builder-Entscheidungen
| Thema | Entscheidung | Grund |
|---|---|---|
| Vorlage | Eigene YAML aus der gesicherten Konfiguration; `TheBToby/Respeaker-XVF3800-Pipecat` nur als Referenz für LED- und Tasten-Logik | Die Vorlage setzt automatische Bereitstellung über HA voraus |
| Prüfung | `esphome config` und `compile` im Docker-Image mit der Version des Dashboards | Format von Mikrofon/Lautsprecher prüft die Komponente erst beim Übersetzen |
| `wake_open_delay_ms` | nicht verwendet | Assist sendet 0; die Komponente wendet es nicht selbst an |

## 8. Tests
Ohne Gerät im Testlauf: oberste Ebene ist das Übersetzen. Am Gerät prüft der Nutzer nach der Liste in T02.

## 9. Aufgaben
### T01 – Konfiguration erstellen und übersetzen
**Ziel:** `docs/esphome/respeaker-assist.yaml` übersetzt fehlerfrei und erfüllt REQ-01 bis REQ-09.
**Dateien:** `docs/esphome/respeaker-assist.yaml`, `docs/esphome/README.md`, `.gitignore` (`docs/esphome/secrets.yaml`, `docs/esphome/.esphome/`)
**Testfälle:**
- [ ] `esphome config respeaker-assist.yaml` endet ohne Fehler.
- [ ] `esphome compile respeaker-assist.yaml` endet erfolgreich (erster Bau dauert einige Minuten: losgelöst starten).
- [ ] `grep -n "voice_assistant" respeaker-assist.yaml` findet nichts; `grep -n "token=\|ws://" respeaker-assist.yaml` findet nichts.
- [ ] Die Ausgabe von `esphome config` enthält `va_pipecat` mit `auto_provision: false`, `api.reboot_timeout: 0s`, `wifi.power_save_mode: NONE` und fünf Phasen in `on_phase`.
- [ ] Vergleich mit `respeaker-original.yaml`: Stummschalter, Lautstärke, `micro_wake_word`-Modelle und Hardware-Blöcke sind unverändert.

**Hinweise:** Fehlt `respeaker-original.yaml`, Aufgabe auf `blocked` setzen. Scheitert das Übersetzen an Mikrofon oder Lautsprecher: 16 kHz mono rein, 24 kHz mono raus, Resampler im Lautsprecher-Pfad ergänzen.

### T02 – Einspielen und Abnahme am Gerät (Nutzer)
**Ziel:** Das Gerät spricht mit Assist; Rückweg ist erprobt beschrieben.
**Ablauf:** Claude übergibt YAML und README; der Nutzer spielt ein und meldet je Punkt das Ergebnis. Abweichungen behebt Claude in der YAML (T01-Tests erneut).
**Prüfliste (Abnahme):**
- [ ] Log: WLAN verbunden, WebSocket verbunden, `hello` empfangen.
- [ ] Assist → Test: Gerät „Küche“ verbunden.
- [ ] Aktivierungswort, „Was steht auf der Einkaufsliste?“: LEDs `listening` → `thinking` → `speaking`, Antwort aus dem Lautsprecher, Runde mit Latenz auf der Testseite.
- [ ] Dazwischensprechen stoppt die Ausgabe.
- [ ] Nachfrage innerhalb von 6 s ohne Aktivierungswort läuft weiter; nach Schweigen `idle`, Sitzung auf der Testseite beendet.
- [ ] Die Antwort löst keine neue Runde aus (sonst `barge_in: false` und Echounterdrückung prüfen).
- [ ] Home Assistant 20 min getrennt: kein Neustart des Geräts.
- [ ] „Setz Milch auf die Einkaufsliste“ landet ohne Rückfrage in MyPantry.

## 10. Offene Punkte
- Mindestversion von ESPHome für `va_pipecat` ist nicht dokumentiert; entscheidet sich beim Übersetzen in T01.
