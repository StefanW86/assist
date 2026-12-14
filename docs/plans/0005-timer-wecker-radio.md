# 0005 – Küchenhelfer: Timer, Wecker und Webradio am Gerät

- **Status:** Accepted
- **Date:** 2026-12-13
- **Design:** https://claude.ai/artifact/SrxJBkA4H26Nc8keFyQhhv#page-p0005 (freigegeben 2026-12-13)

## Intent
Assist soll beim Kochen helfen: mehrere Timer und Wecker per Sprache, die am ReSpeaker klingeln, und Webradio auf dem Lautsprecher des Geräts. Auslöser: Der ReSpeaker „Küche“ hängt seit Spec 0003 direkt an Assist, kann bisher aber nur Gespräche führen. Weitere ReSpeaker in anderen Räumen folgen; alles wird je Gerät gedacht.

## User stories
1. Als Koch möchte ich am Gerät mehrere Timer stellen („Nudeln 8 Minuten“, „Timer 6 Minuten“), damit ich parallele Garzeiten im Blick habe.
2. Als Koch möchte ich, dass das Gerät nach Ablauf klingelt, bis ich „Stop“ sage, damit ich nichts verpasse.
3. Als Nutzer möchte ich Timer abfragen, ändern und löschen („Wie lange noch?“, „Lösch den Nudel-Timer“).
4. Als Nutzer möchte ich einmalige und wiederkehrende Wecker stellen („morgen 6:30“, „jeden Werktag 6:30“) und wiederkehrende aus- und einschalten.
5. Als Nutzer möchte ich von einem anderen Gerät oder aus der Web-App Timer/Wecker für ein benanntes Gerät stellen, abfragen und löschen („Wecker im Schlafzimmer um 6:30“).
6. Als Nutzer möchte ich per Sprache einen Radiosender starten, der auf dem Gerät spielt, an dem ich spreche, oder per Raumangabe auf einem anderen Assist-Gerät.
7. Als Nutzer möchte ich Radio stoppen, die Lautstärke ändern und fragen, was läuft.
8. Als Betreiber möchte ich in den Einstellungen Radio-Favoriten pflegen und jedem Gerät seinen Media Player aus Home Assistant zuordnen.
9. Als Nutzer möchte ich in der Web-App alle Timer und Wecker aller Geräte sehen (Restzeit bzw. nächster Termin, Zustand) und sie dort anlegen, ändern, löschen sowie wiederkehrende Wecker aus- und einschalten.
10. Als Nutzer möchte ich in der Web-App je Gerät sehen, ob und welcher Sender läuft, einen Favoriten per Klick starten, stoppen und die Lautstärke ändern.
11. Als Betreiber möchte ich die Einstellungen nach Bereichen gegliedert sehen statt als eine lange Liste, damit ich schneller finde, was ich suche.
12. Als Betreiber möchte ich eigene Tondateien hochladen und je einen Klingelton für Timer und für Wecker wählen.

## Goals
- Klingeln ohne GPT-Live-Sitzung und ohne Home Assistant.
- Timer und Wecker überleben einen Neustart des Servers (Deploy).
- Mehrere Geräte von Anfang an im Datenmodell und in den Werkzeugen.

## Non-goals
- Schlummern; Ansage des Timer-Namens; eigener Ton je einzelnem Eintrag oder je Gerät.
- Nachklingeln oder Benachrichtigung, wenn das Gerät beim Ablauf nicht verbunden ist.
- Klingeln in der Web-App.
- Radio auf fremden Media Playern (Sonos usw.).
- iPhone-Design und -Tests für die Ansicht „Timer, Wecker, Radio“; iPad, Android.
- Umbau des vorhandenen HA-Weckers im Gerät (`alarm_time`, `alarm_on`, `alarm_action`): bleibt unberührt.

## Anti-goals
- Das Klingeln darf nie eine GPT-Live-Sitzung öffnen oder Kosten bei OpenAI auslösen.
- Timer dürfen nicht im Sprachmodell „gemerkt“ werden; Quelle ist allein die Datenbank.

## Platforms
- Geräte: ReSpeaker XVF3800 mit ESPHome 2026.11.3 und `va_pipecat` (Fork `StefanW86/pipecat-homeassistant`), per `ws://` an Assist. Heute ein Gerät („Küche“), künftig mehrere.
- Ansicht „Timer, Wecker, Radio“: nur Desktop-Browser (Chromium 1440×900), nur dunkel.
- Einstellungen (umgebaut): Desktop und iPhone (WebKit, Touch), nur dunkel.
- Server: Node 26, Docker, Zeitzone der Wecker Europe/Berlin.

## Technology
- Bestehender Stack: Hono-Server, `node:sqlite`, React/Vite, vorhandene shadcn/Radix-Bausteine in `web/components/ui`. Keine neue Abhängigkeit.
- Zeitrechnung und Planung mit `Temporal` (in Node 26 eingebaut, geprüft mit v26.13.0): je Eintrag nächster Auslösezeitpunkt in SQLite, ein Zeitgeber auf den nächsten fälligen Eintrag; beim Start neu einlesen.
- Geräteprotokoll `va-pipecat`: neue Servernachricht zum Starten des Klingelns (das Gerät vergleicht Teilstrings, Nachrichten kompakt halten). Im Fork ein Auslöser dafür, im YAML schaltet er `timer_ringing` ein (vorhanden: Ton in Schleife, LEDs, Musik leiser, „Stop“-Wort, Auto-Aus nach 15 min). Fork-Commit im YAML neu festnageln.
- Werkzeuge fürs Sprachmodell (Gerät und Web-App): Timer/Wecker stellen, auflisten (mit Restzeit bzw. nächstem Termin), ändern, löschen, wiederkehrenden Wecker aus/an; Radio starten, stoppen, Lautstärke, Status. Das aufrufende Gerät ist dem Server bekannt und Standardziel.
- Radio: Favoriten in den Einstellungen (Name + Stream-Adresse) treffen zuerst; sonst Suche über die offene API von radio-browser.info. Wiedergabe über Home Assistant (ha-mcp, `media_player.play_media`) auf dem dem Gerät zugeordneten Media Player (Küche: `media_player.respeaker_xvf3800_assistant_media_player`).
- Frontend: neue Ansicht „Timer, Wecker, Radio“ neben Sprache, Test und Einstellungen.
- API: bestehender Stil der Einstellungs-Routen; neu Favoriten (anlegen, ändern, löschen, auflisten), Feld „Media Player“ am Gerät, Timer/Wecker (auflisten, anlegen, ändern, löschen, aus/an) und Radio je Gerät (Status, Favorit starten, stoppen, Lautstärke). Web-Ansicht und Sprachwerkzeuge nutzen dieselbe Fachlogik.

## Constraints
- Stefan flasht das Gerät selbst über das ESPHome-Dashboard und nimmt am Gerät ab; Tests laufen mit Fake-Gerät und Fake-Live.
- Merge nach `main` deployt sofort nach Prod.
- Das Gerät wertet Nachrichten per Teilstring aus, kein JSON-Parser.

## Approaches considered
- **Klingeln über Home Assistant** (Durchsage auf dem Media Player): kein Firmware-Umbau, aber von HA abhängig, „Stop“-Wort und Klingel-LEDs fehlen. Verworfen.
- **Timer läuft im Gerät:** klingelt auch ohne Server, aber größter Firmware-Umbau, Abfragen und mehrere benannte Timer aufwendig. Verworfen.
- **Assist → Gerät über WebSocket:** gewählt; nutzt die vorhandene Klingel-Logik des Geräts.
- **Planung mit `croner`:** neue Abhängigkeit und Cron-Syntax als Zwischenformat. Verworfen zugunsten von `Temporal`.
- **Sender nur Favoriten / nur freie Suche:** verworfen; Favoriten sind zuverlässig, die Suche deckt den Rest.

## Decisions
1. **Klingelweg Assist → Gerät direkt.** Server führt Timer und Wecker, das Gerät klingelt lokal. Keine GPT-Sitzung, kein HA.
2. **Wecker einmalig und wiederkehrend** (Wochentage), ohne Schlummern. Wiederkehrende bleiben bestehen und sind aus-/einschaltbar.
3. **Gerätebezug:** Ein Timer/Wecker gehört dem Gerät, an dem er gestellt wurde, und klingelt nur dort. Abfragen und Löschen von jedem Gerät; mit Raumangabe (= Gerätename in Assist) auch für ein anderes Gerät stellbar.
4. **Web-App per Sprache:** Timer/Wecker und Radio nur für ein benanntes Gerät; gibt es genau ein Gerät, wird es ohne Nachfrage genommen, bei mehreren fragt Assist nach.
5. **Gerät beim Ablauf nicht verbunden → verfällt.** Einmalige Einträge sind weg, wiederkehrende Wecker laufen zum nächsten Termin weiter. Kein Nachklingeln, keine Benachrichtigung (Stefans Entscheidung gegen die Empfehlung „Nachklingeln + HA-Benachrichtigung“).
6. **Alle klingeln gleich.** Szenario Nudeln und Eier gleichzeitig: nur Klingeln; „Welcher Timer war das?“ beantwortet Assist in einer vom Nutzer gestarteten Sitzung (abgelaufene Einträge bleiben dafür kurz abfragbar).
7. **Klingeln auch während eines laufenden Gesprächs**; „Stop“ beendet zuerst das Klingeln (vorhandenes Verhalten im YAML). Beenden nur durch „Stop“ oder nach 15 min.
8. **Grenzen:** beliebig viele Timer, Dauer 1 s bis 24 h, Name freiwillig. Ungültige Angaben (Dauer 0, Uhrzeit unklar, unbekanntes Gerät) meldet das Werkzeug als Fehler, Assist fragt nach.
9. **Radio-Ziel:** ohne Raumangabe das sprechende Gerät, mit Raumangabe ein anderes Assist-Gerät. Fehlt die Media-Player-Zuordnung oder ist HA nicht erreichbar: gesprochene Fehlermeldung.
10. **Sender:** Favoriten zuerst, dann radio-browser.info, bester Treffer.
11. **Plattform UI:** Die neue Ansicht nur für Desktop (zweimal so entschieden); die umgebauten Einstellungen für Desktop und iPhone.
12. **Ansicht in der Web-App, voll bedienbar** (nachträglich ergänzt, Stefan: „alle Timer/Wecker und Co sichtbar“): alle Timer und Wecker aller Geräte mit Name, Gerät, laufender Restzeit bzw. nächstem Termin und Zustand (läuft, geklingelt, verpasst, aus); anlegen und ändern per Formular (Dauer bzw. Uhrzeit, Wochentage, Gerät, Name), löschen, wiederkehrende Wecker aus/an.
13. **Radio in der Ansicht:** je Gerät Zustand und Sender, Favorit per Klick starten, Stopp, Lautstärke. Favoritenpflege bleibt in den Einstellungen; freie Sendersuche nur per Sprache.
14. **Einstellungen nach Bereichen** (nachträglich ergänzt, Stefan: „aktuell eine lange Liste links, mach das übersichtlicher“): Assistent, MCP-Server, Sprache und Live, Geräte, Radio, Klingeltöne, System. Desktop: Bereichsnavigation links, rechts nur der gewählte Bereich. iPhone zieht mit: Bereichsliste, ein Tap öffnet den Bereich als eigene Seite mit Zurück-Pfeil; die bestehenden iPhone-Tests der Einstellungen werden angepasst. Inhalte der bestehenden Bereiche bleiben unverändert.
15. **Eigene Klingeltöne** (nachträglich ergänzt, Stefans Wahl gegen die Empfehlung „feste Töne in der Firmware“): In den Einstellungen Tondateien hochladen und je eine für Timer und für Wecker wählen; Vorgabe ist der eingebaute Ton. Das Gerät lädt die Datei beim Klingeln per HTTP von Assist; gelingt das nicht, klingelt der eingebaute Ton. Sechs Bereiche werden damit sieben (Klingeltöne).
16. **Sendersuche nur Deutschland**; ausländische Sender über Favoriten. **Fork:** die Firmware-Änderung wird direkt nach `main` des Forks gemergt.

## Glossary
- **Timer:** läuft eine Dauer ab und klingelt einmal.
- **Wecker:** klingelt zu einer Uhrzeit, einmalig oder an Wochentagen wiederkehrend.
- **Klingeln:** lokaler Ton in Schleife am Gerät (`timer_ringing`), ohne Sprachausgabe.
- **Gerät / Raum:** ein in Assist angelegter ReSpeaker; sein Name („Küche“) ist die Raumangabe.
- **Favorit:** in Assist gespeicherter Sender mit Name und Stream-Adresse.
- **Zugeordneter Media Player:** HA-Entität des Geräts, auf der Radio läuft.

## Left to the builder
Nichts ausdrücklich überlassen.
