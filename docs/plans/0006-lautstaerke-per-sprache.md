# 0006 – Lautstärke per Sprache und neue Lautstärke-Skala am Gerät

- **Status:** Accepted
- **Date:** 2026-12-14

## Intent
Stefan will die Lautstärke des ReSpeakers „Küche“ (später auch anderer Hardware) per Sprache steuern, für Musik und Sprachausgabe. Heute gibt es dafür nur `radio_volume` (absolut, auf Radio benannt). Dazu ist die Skala am Gerät unbrauchbar: Nur 70–100 % sind hörbar, darunter kommt praktisch nichts mehr. Ursache: Der Treiber `aic3104` (formatBCE, Ref 2026.11.1) bildet 0–100 % linear auf 0 bis −64 dB ab (0,5-dB-Schritte, 70 % ≈ −19 dB, 50 % ≈ −32 dB).

## User stories
1. Als Nutzer will ich „mach lauter“ oder „leiser“ sagen, damit sich Musik und Stimme um einen Schritt ändern.
2. Als Nutzer will ich „stell die Lautstärke auf 40 %“ sagen, damit ein fester Wert gilt, auch ohne laufende Musik.
3. Als Nutzer will ich fragen „wie laut ist es?“, damit ich den aktuellen Wert und gegebenenfalls „stumm“ höre.
4. Als Nutzer will ich, dass jeder Wert zwischen 1 und 100 % hörbar ist, damit Tasten, HA-Regler, Assist-Regler und Sprache sinnvoll nutzbar sind.

## Goals
- Ein Werkzeug `device_volume` für Setzen, Ändern und Abfragen der Gerätelautstärke.
- Eine neue Skala am ReSpeaker: 1 % ist der leiseste hörbare Pegel, 100 % = 0 dB, 0 % = stumm.
- Neue Hardware braucht keine Codeänderung in Assist: Es genügt ein HA-Media-Player, der dem Assist-Gerät zugeordnet ist.

## Non-goals
- Getrennte Lautstärken für Musik und Stimme: Die Kopplung bleibt.
- Stummschalten per Sprache.
- Änderungen an der Web-Oberfläche: Der Radio-Regler bleibt bei 0–100 %.
- Steuerung von HA-Media-Playern ohne Assist-Gerät.
- Änderungen an der Server-Verstärkung „Verstärkung am Gerät“ (100–800 %): Sie bleibt als Einstellung.

## Anti-goals
- Die Stimme darf nicht doppelt abgeschwächt werden (einmal über die Media-Player-Kette bzw. den DAC, einmal über den Multiplikator in `va_pipecat`).
- Keine gerätespezifische Umrechnung im Assist-Server.

## Platforms
- ReSpeaker XVF3800 „Küche“: ESPHome-YAML `docs/esphome/respeaker-assist.yaml`, Komponente `va_pipecat` (StefanW86/pipecat-homeassistant, fester Commit).
- Assist-Server (Node, Hono, TypeScript). Sprache kommt vom Gerät oder aus dem Browser (Seite „Live“).

## Technology
- Server: bestehender Werkzeug-Mechanismus (`functionTool`, `resolveDevice`, `DEVICE_PARAM`), HA-Aufrufe wie in `server/radio/radio.ts` (`media_player.volume_set`, `volume_mute`, Zustand mit `volume_level` und `is_volume_muted`).
- Gerät: Media Player `speaker_source` mit `volume_min`/`volume_max`. Laut ESPHome-Doku skaliert er die Nutzer-Lautstärke auf diesen Bereich.
- Tests: Vitest und Typecheck, keine E2E.

## Constraints
- Kopplung: Die Media-Player-Lautstärke gilt auch für die Stimme (`on_volume`/`on_mute`/`on_unmute` → `va_pipecat.set_volume`).
- Die neue Skala erfordert neues Flashen des Geräts.
- In HA meldet `volume_level` die Nutzer-Lautstärke (0–1), nicht den skalierten Wert.

## Approaches considered
- **Getrennte Lautstärken für Musik und Stimme:** verworfen. Stefan will eine gemeinsame Lautstärke.
- **Gekoppelt plus Stimm-Offset per Sprache:** verworfen.
- **Umrechnung im Assist-Server** (gesprochene 10 % → 70 % am Gerät): verworfen. Tasten, HA und Regler hätten weiter die steile Skala, und jede Hardware bräuchte eine eigene Umrechnung im Server.
- **Neue Skala am Gerät über `volume_min`/`volume_max` (gewählt):** Sie gilt für alle Bedienwege, kostet aber ein Neuflashen.
- **`radio_volume` behalten und ein neues Werkzeug dazunehmen:** verworfen. Das wären zwei Wege für dasselbe.

## Decisions
1. **Kopplung bleibt:** eine Gerätelautstärke für Musik und Stimme, die des HA-Media-Players am Assist-Gerät.
2. **Skala am Gerät:** Der Media Player bekommt `volume_min: 60%` und `volume_max: 100%`. Damit entspricht 1 % etwa −25 dB, 100 % = 0 dB. Stefan hat den festen Wert 60 % gewählt (mehr Spielraum nach unten als 70 %). Genau 0 % gibt `speaker_source` als Stille weiter (ESPHome 2026.11.3, `apply_speaker_volume_`).
3. **Stimme folgt derselben Skala:** Laut ESPHome-Quellen reicht die Media-Player-Lautstärke über Resampler und Mixer bis zum DAC `aic3104`, der den ganzen Ausgang regelt, also auch die Stimme. Der Multiplikator in `va_pipecat` schwächt die Stimme ein zweites Mal ab. Deshalb bleibt `va_pipecat` fest auf 100 %, und Lautstärke wie Stummschalten regelt allein der DAC.
4. **Werkzeug `device_volume`** ersetzt `radio_volume`. Es kennt drei Arten:
   - absolut setzen (0–100 %),
   - relativ ändern (±10 Prozentpunkte je Schritt; bei „viel lauter/leiser“ wählt das Modell mehrere Schritte),
   - abfragen (Wert und „stumm“).
   Per Sprache gilt 1–100 %, weil 0 % auch die Stimme stumm macht. „Auf 0“ oder „leiser“ endet also bei 1 %. Tasten und Regler können weiter auf 0.
5. **Stumm:** Setzen und Ändern heben eine Stummschaltung auf.
6. **Prompt:** Lautstärke nur über `device_volume`, nie über `ha_call_service`. `radio_status` meldet die Lautstärke weiter.
7. **Zielgerät:** wie bei Radio und Timer (`resolveDevice`). Zuerst der genannte Raum, sonst das sprechende Gerät, sonst das einzige. Im Browser trifft „lauter“ heute also die Küche, bei mehreren Geräten fragt der Assistent nach.
8. **Fehler:** wie beim Radio, als Werkzeugergebnis, das der Assistent ausspricht. Fälle:
   - unbekanntes Gerät
   - Gerät nötig
   - kein Media Player zugeordnet
   - Media Player nicht erreichbar oder Lautstärke unbekannt (dann kein relativer Schritt)
   - HA-Fehler
   - ungültiger Wert
9. **Oberfläche:** bleibt unverändert.
11. **Update der ReSpeaker-Integration** (formatBCE) von 2026.11.1 auf 2026.12.5. Das bringt einen Fix für den LED-Ring und „Output gain“ (analog +0–6 dB). Die Verstärkung kommt als Regler in HA mit Standard 0 dB; Stefan testet sie bei Bedarf schrittweise. ESPHome selbst bleibt auf 2026.11.3, das ist die neueste stabile Version. Kein Update ändert die Lautstärke-Abbildung des DAC.
10. **Abnahme am Gerät:** 0 %, 50 % und 100 % mit Musik und Stimme anhören. „Lauter“, „leiser“, „auf 40 %“ und „wie laut?“ per Sprache prüfen, auch bei vorher stummgeschaltetem Gerät.

## Glossary
- **Gerätelautstärke:** Lautstärke des HA-Media-Players, der einem Assist-Gerät zugeordnet ist. Sie gilt für Musik und Stimme.
- **Skala:** Abbildung der Nutzer-Lautstärke 0–100 % auf den Pegel am Gerät (über `volume_min`/`volume_max`).
- **Schritt:** 10 Prozentpunkte bei „lauter“ oder „leiser“.
