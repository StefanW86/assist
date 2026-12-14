# 0006 – Spec: Lautstärke per Sprache und neue Lautstärke-Skala am Gerät

- **Status:** In Progress · **Datum:** 2026-12-14
- **Quelle:** [Plan 0006](../plans/0006-lautstaerke-per-sprache.md) · **Fortschritt:** [tasks.json](0006-lautstaerke-per-sprache.tasks.json)
- **Größe:** klein (1 Treffer: externe Integration HA/ESPHome) → eine Session
- **Umsetzung:** Skill `stefan:implement`, Branch `feature/0006-lautstaerke-per-sprache` von `main`
- **Vorab vom Nutzer:** keine. Nach dem Merge: Gerät mit der neuen YAML flashen (`docs/esphome/README.md` Abschnitt 3) und am Gerät abnehmen (Abschnitt 10).

## 1. Umfang
Ein Werkzeug `device_volume` setzt, ändert und liest die Gerätelautstärke, also die des HA-Media-Players am Assist-Gerät. Sie gilt für Musik und Stimme. Das Werkzeug ersetzt `radio_volume`. Am ReSpeaker bildet eine neue Skala 1–100 % auf den hörbaren Bereich ab. Die Stimme wird dort nur noch einmal abgeschwächt.
Die ReSpeaker-Integration wird auf 2026.12.5 gehoben; deren Ausgangsverstärkung ist in HA als Regler einstellbar. **Nicht im Umfang:** getrennte Lautstärken für Musik und Stimme, Stummschalten per Sprache, Änderungen an der Web-Oberfläche (Radio-Regler und `PUT /api/radio/:deviceId/volume` bleiben 0–100), HA-Media-Player ohne Assist-Gerät, die Einstellung „Verstärkung am Gerät“, E2E-Tests.

## 2. Stack, Plattformen, Struktur
Bestehendes Projekt, Befehle laut `CLAUDE.md`. Neu:
- `server/ha/mediaPlayer.ts`: HA-Zugriff auf einen Media Player (Dienst aufrufen, Zustand lesen). Den Code dafür aus `server/radio/radio.ts` (`call`, `statusOf`) herauslösen, Radio nutzt ihn danach mit.
- `server/volume/volume.ts`, `server/volume/tools.ts` mit Tests daneben.
- ESPHome-Prüfung ohne Gerät: `docker run --rm -v "$TMP":/config esphome/esphome:2026.11.3 config /config/respeaker-assist.yaml`, wobei `$TMP` eine Kopie der YAML und eine `secrets.yaml` mit Platzhaltern enthält. Nichts davon ins Repo.

## 4. Schnittstellen
**Werkzeug** `device_volume` (Function-Tool wie `RADIO_TOOL_DEFS`, Endpunkt `/api/tools/device_volume`):

| Argument | Typ | Bedeutung |
|---|---|---|
| `action` | `"set"` \| `"change"` \| `"get"` | Pflicht |
| `volume_pct` | integer | bei `set`: Zielwert |
| `steps` | integer ≠ 0 | bei `change`: Schritte zu je 10 Prozentpunkten, positiv = lauter |
| `device` | string | `DEVICE_PARAM` |

Ergebnis: `{ volume_pct, muted, device }`, bei Begrenzung zusätzlich `limited: "min" | "max"`. Fehler: `{ error }` mit
- `device_required` / `unknown_device` (samt `devices`, aus `resolveDevice`)
- `no_media_player`
- `unavailable`: Media Player `unavailable`/`unknown` oder HA nicht lesbar
- `volume_unknown`: kein `volume_level` bei `change`
- `invalid_volume`: `set` ohne ganze Zahl oder `change` ohne ganze Zahl ≠ 0
- `ha_failed`

**Home Assistant** über ha-mcp:
- Dienste über `ha_call_service`: `media_player.volume_set` (`volume_level` 0–1), `media_player.volume_mute` (`is_volume_muted: false`).
- Zustand über `ha_get_state`: `attributes.volume_level`, `attributes.is_volume_muted`.

## 5. Anforderungen
- **REQ-01** `set` setzt `volume_pct` und begrenzt per Sprache auf 1–100. Unter 1 ergibt 1 mit `limited: "min"`, über 100 ergibt 100 mit `limited: "max"`.
- **REQ-02** `change` rechnet von der aktuellen Lautstärke aus: aktuell (auf ganze Prozent gerundet) + `steps` × 10, begrenzt auf 1–100 mit `limited` wie REQ-01. Ausnahme: Liegt der aktuelle Wert schon unter 1, ändert `change` mit negativen Schritten nichts (kein `volume_set`) und meldet `limited: "min"`.
- **REQ-03** `get` liefert `volume_pct` (gerundet) und `muted`, ohne etwas zu ändern.
- **REQ-04** Ist der Media Player stummgeschaltet, heben `set` und `change` die Stummschaltung nach dem Setzen auf. Das Ergebnis meldet dann `muted: false`. Ist er nicht stumm, gibt es keinen `volume_mute`-Aufruf.
- **REQ-05** Zielgerät nach `resolveDevice`: zuerst der genannte Raum, sonst das sprechende Gerät, sonst das einzige. Das gilt auch im Browser.
- **REQ-06** Fehlerfälle nach Abschnitt 4. Bei jedem Fehler gibt es keinen weiteren HA-Aufruf. Scheitert `volume_mute` nach erfolgreichem `volume_set`, lautet das Ergebnis `ha_failed`.
- **REQ-07** `radio_volume` entfällt in Werkzeugdefinitionen, Werkzeugliste (`server/delegation.ts`) und Prompt. Der Prompt sagt: Lautstärke nur mit `device_volume`, nie mit `ha_call_service`. „Lauter“ und „leiser“ bedeuten `change` mit ±1, „viel lauter/leiser“ ±2 oder ±3. `radio_status` meldet weiter `volume_pct`. Die Radio-Route `PUT /api/radio/:deviceId/volume` und `radio.setVolume` bleiben unverändert (0–100).
- **REQ-08** ReSpeaker-YAML, Media Player `external_media_player`: `volume_min: 60%`, `volume_max: 100%`.
- **REQ-09** ReSpeaker-YAML: `va_pipecat` schwächt die Stimme nicht mehr ab. Alle `va_pipecat.set_volume`-Aufrufe in `va_ready`, `on_mute`, `on_unmute` und `on_volume` entfallen; der Standardwert von `va_pipecat` ist 1.0. LED-Anzeige und Entprellung bleiben.
- **REQ-11** ReSpeaker-YAML: `respeaker_lite_ref` steht auf `2026.12.5` (vorher `2026.11.1`).
- **REQ-12** ReSpeaker-YAML: Es gibt eine Zahl „Output gain“ (`platform: template`, 0–6 dB, Schritt 1, Standard 0, `restore_value: yes`, `entity_category: config`). `on_value` ruft `id(aic3104_dac).set_output_gain((uint8_t) x)` auf, wie im Paket `packages/xvf3800/hardware.yaml` von 2026.12.5. Bei 0 bleiben die Pegel der XVF3800-Firmware unverändert.
- **REQ-10** `docs/esphome/README.md` nennt unter „Unterschiede zum Original“ die neue Skala (0 % stumm, 1 % ≈ −25 dB, 100 % = 0 dB) und dass der DAC allein die Lautstärke der Stimme regelt. Dazu die Integration 2026.12.5 und „Output gain“ mit dem Hinweis, dass der eingebaute Verstärker über etwa 2,5–3 W verzerrt: nur schrittweise anheben. Die Zeile „Unverändert: … Lautstärke …“ wird angepasst.

## 7. Builder-Entscheidungen
| Thema | Entscheidung | Grund |
|---|---|---|
| Ort | eigenes Modul `server/volume/`, HA-Zugriff in `server/ha/mediaPlayer.ts` gemeinsam mit Radio | Die Lautstärke ist keine Radio-Funktion. Dienstaufruf und Zustand lesen stünden sonst doppelt. |
| Ein Werkzeug mit `action` | statt drei Werkzeugen | eine Beschreibung für das Modell, gleiche Ziel- und Fehlerlogik |
| Ergebniswert | den berechneten Zielwert melden, nicht neu lesen | HA meldet den neuen `volume_level` oft verzögert |
| Prüfung der YAML | `esphome config` im Container der Dashboard-Version | Ein Gerät gibt es nur bei der Abnahme. |

**Fakten** (ESPHome 2026.11.3 und formatBCE `aic3104` 2026.11.1, Quellen gelesen am 2026-12-14):
- `speaker_source` rechnet die Lautstärke auf `[volume_min, volume_max]` um. Werte unter 0,001 gehen als 0 (Stille) durch.
- Resampler und Mixer geben die Lautstärke an den `i2s_audio`-Lautsprecher weiter, mit `audio_dac` an den DAC, also für den ganzen Ausgang samt Stimme.
- `aic3104` ordnet 0–1 linear −64…0 dB zu: 0,6 ≈ −25,5 dB. In 2026.12.5 ist das unverändert. Neu ist dort `set_output_gain` (analog, +0–6 dB auf HPLOUT, HPROUT und LOP, 5 s nach dem Start gesetzt und jede Minute geprüft). Die Integration verlangt ESPHome ≥ 2026.11.0.
- ESPHome 2026.11.3 ist die neueste stabile Version (2026.12.0 nur als Beta).

**Annahme ohne Beleg** (bei der Abnahme zu prüfen): Stummschalten am Media Player schaltet über den DAC auch die Stimme stumm.

## 8. Tests
**Seams:**
- `createVolume` bzw. die Werkzeugfunktion mit gefälschtem ha-mcp (`callTool`), wie in `server/radio/radio.test.ts`
- Werkzeugliste und Prompt (`server/live.test.ts`, `server/delegation.test.ts`)

Ebenen: Unit und Integration mit Vitest. Keine E2E (Wunsch des Nutzers). Die YAML wird mit `esphome config` geprüft. Testdaten: eigener Speicher je Test wie in den bestehenden Radio-Tests.

## 9. Aufgaben
### T01 – Werkzeug `device_volume`
**Ziel:** Per Sprache lässt sich die Gerätelautstärke setzen, ändern und abfragen; `radio_volume` ist ersetzt.
**Anforderungen:** REQ-01 bis REQ-07
**Dateien:**
- neu: `server/ha/mediaPlayer.ts`, `server/volume/volume.ts`, `server/volume/tools.ts` (+ Tests)
- geändert: `server/radio/radio.ts`, `server/radio/tools.ts` (+ Tests), `server/tools.ts`, `server/live.ts`, `server/delegation.ts`, `server/prompt.ts`, `server/live.test.ts`, `server/delegation.test.ts`

**Testfälle:**
- [ ] `set` 40 bei 70 % → `volume_set` mit `volume_level` 0.4, Ergebnis `{ volume_pct: 40, muted: false, device: "Küche" }`.
- [ ] `set` 0 → 1 mit `limited: "min"`; `set` 150 → 100 mit `limited: "max"`; `set` „laut“ bzw. 12.5 → `invalid_volume`, ohne HA-Aufruf.
- [ ] `change` +1 bei 55 % → 65; `change` −3 bei 20 % → 1 mit `limited: "min"`; `change` +2 bei 95 % → 100 mit `limited: "max"`; `change` −1 bei 0 % → keine Änderung, `volume_pct: 0`, `limited: "min"`, kein `volume_set`; `change` mit `steps` 0 → `invalid_volume`.
- [ ] `get` bei 0.33 und stumm → `{ volume_pct: 33, muted: true }`, kein Dienstaufruf.
- [ ] Stumm bei `set`: danach `volume_mute` mit `is_volume_muted: false`, Ergebnis `muted: false`. Nicht stumm: kein `volume_mute`. `volume_mute` scheitert → `ha_failed`.
- [ ] Fehler: Gerät ohne Media Player → `no_media_player`; Zustand `unavailable` → `unavailable`; `change` ohne `volume_level` → `volume_unknown`; `volume_set` scheitert → `ha_failed`; unbekannter Raum → `unknown_device` mit `devices`; zwei Geräte ohne Raum und ohne sprechendes Gerät → `device_required`.
- [ ] Werkzeugliste der Sitzung enthält `device_volume` und nicht `radio_volume`. `/api/tools/device_volume` ist erreichbar, `/api/tools/radio_volume` nicht. Der Prompt nennt `device_volume` und nicht `radio_volume`.
- [ ] Bestehende Radio-Tests (Play, Stop, Status, Route `PUT …/volume`) bleiben grün, nachdem sie auf `server/ha/mediaPlayer.ts` umgestellt sind. Die Tests zu `radio_volume` werden entfernt.

### T02 – Neue Skala am ReSpeaker
**Ziel:** Die YAML hat die neue Skala; die Stimme wird nur noch über den DAC geregelt.
**Anforderungen:** REQ-08 bis REQ-12
**Dateien:** `docs/esphome/respeaker-assist.yaml`, `docs/esphome/README.md`
**Testfälle:**
- [ ] `esphome config` (2026.11.3, Platzhalter-Secrets) läuft ohne Fehler durch.
- [ ] `grep -c "va_pipecat.set_volume" docs/esphome/respeaker-assist.yaml` ergibt 0. Am Media Player stehen `volume_min: 60%` und `volume_max: 100%`. `respeaker_lite_ref` ist `2026.12.5`, und „Output gain“ ruft `set_output_gain` auf.

## 10. Offene Punkte
Abnahme am Gerät nach dem Flashen, durch den Nutzer:
- 1 %, 50 % und 100 % mit Radio und Stimme: Alle drei sind hörbar, und Stimme und Musik klingen gleich stark.
- 0 % per Regler: stumm.
- Per Sprache „lauter“, „viel leiser“, „auf 40 %“ und „wie laut ist es?“, auch bei vorher stummgeschaltetem Gerät.
- „Output gain“ in HA ist sichtbar und steht auf 0 dB. Ist 100 % zu leise, 1–2 dB testen und auf Verzerrung achten.
- LED-Ring nach dem Update wie bisher.
- Stumm per Taste: Die Stimme ist ebenfalls stumm (belegt die Annahme aus Abschnitt 7).
