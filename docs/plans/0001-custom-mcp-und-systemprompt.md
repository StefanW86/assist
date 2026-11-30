# 0001 – Einstellungen: eigene MCP-Server und Systemprompt

- **Status:** Accepted
- **Date:** 2026-11-30
- **Design:** https://claude.ai/artifact/SrxJBkA4H26Nc8keFyQhhv#page-p0001 (freigegeben 2026-11-30)

## Intent
Assist soll neben Home Assistant weitere MCP-Server nutzen, zuerst MyPantry (Einkaufsliste, Vorrat, Rezepte, Wochenplan). Dafür kommt ein Einstellungsmenü in die App: eigene MCP-Server verwalten und einen Systemprompt-Zusatz hinterlegen, ohne `.env` oder Code anzufassen. Nutzer ist der einzelne App-Nutzer (Login per `APP_PASSWORD`).

## User stories
1. Als Nutzer will ich in den Einstellungen einen MCP-Server mit Name, URL, Beschreibung, optionalem Bearer-Token, Modus und Bestätigungsregel anlegen, damit Assist dessen Werkzeuge nutzt (z. B. „Setz Milch auf die Einkaufsliste“).
2. Als Nutzer will ich Server bearbeiten, löschen und ein-/ausschalten.
3. Als Nutzer will ich „Verbindung testen“ und sehe die Tool-Liste oder einen verständlichen Fehler.
4. Als Nutzer will ich einen Systemprompt-Zusatz hinterlegen (z. B. Namen, Haushalt, Vorlieben), der in jedem Gespräch gilt.
5. Als Nutzer will ich bei schreibenden Werkzeugen (z. B. `artikel_entfernen`) per Sprache gefragt werden, bevor sie ausgeführt werden – je Server einstellbar.
6. Als Nutzer will ich bei einem nicht erreichbaren Server trotzdem sprechen können und einen Hinweis sehen.

Randfälle je Story:
- Leerzustand: keine Server → Hinweistext und „Server hinzufügen“; leerer Prompt-Zusatz = nichts anhängen.
- Validierung: Name Pflicht, eindeutig, max. 40 Zeichen; URL Pflicht, `http(s)://`; Direkt-Modus nur mit `https://`; Beschreibung Pflicht (max. 300 Zeichen); Prompt-Zusatz max. 4000 Zeichen.
- Token: wird nach dem Speichern nie wieder ausgeliefert, Anzeige nur „gesetzt“; Feld leer lassen = behalten, explizit „entfernen“ möglich.
- Gleichzeitige Bearbeitung (zwei Geräte): letzter Speichervorgang gewinnt; Einzelnutzer, kein Konfliktschutz nötig.
- Änderungen gelten ab dem nächsten Gesprächsstart, laufende Gespräche bleiben unverändert.

## Goals
- MyPantry per API-Key als eigener Server nutzbar, im Browser-Gespräch und (Direkt-Modus) am Telefon.
- Tokens verlassen den Server nur dorthin, wohin der Modus sie schickt (MCP-Server bzw. OpenAI bei Direkt-Modus).
- Eingebaute Sicherheitsregeln (HA-Guard, Bestätigungen) bleiben unverändert und nicht editierbar.

## Non-goals
- OAuth-Login-Flow für MCP-Server.
- Beliebige Header (nur Bearer-Token).
- ha-mcp in die Einstellungen verschieben – bleibt in `.env` mit eigenem Guard.
- Mehrere Nutzer oder Rollen.
- Tool-Auswahl je Server (einzelne Tools an/aus).

## Anti-goals
- Keine Tokens im Browser (weder localStorage noch API-Antworten).
- Ein ausgefallener eigener Server darf Gespräche (inkl. HA) nie blockieren.
- Der Prompt-Zusatz darf die eingebauten Regeln nicht ersetzen.

## Platforms
- iPhone (Safari, Hochformat, ca. 390×844) und Desktop (Browser, ab 1280 breit). Beide im Browser wie die bestehende App.
- Android und iPad: kein eigenes Design, keine Tests.

## Technology
- Bestand: React 19 + Vite + Tailwind 4, shadcn/ui auf Radix („new-york“, lucide); Server Hono auf Node ≥ 24; `@modelcontextprotocol/sdk`; OpenAI Live (`gpt-live-1`) mit Delegation an Responses.
- Neu: Komponenten per shadcn ergänzen (z. B. Switch, Select, Textarea, Card, Dialog/Sheet); alle Bedienelemente aus shadcn.
- Speicher: `node:sqlite` (eingebaut), Datei in einem Docker-Volume (Compose-Volume ergänzen). Tokens mit AES-256-GCM verschlüsselt, Schlüssel aus neuer `.env`-Variable (z. B. `SETTINGS_KEY`).
- API (hinter `requireAuth`):
  - `GET/PUT /api/settings/prompt`
  - `GET/POST /api/settings/mcp`, `PUT/DELETE /api/settings/mcp/:id`
  - `POST /api/settings/mcp/:id/test` → Tool-Liste oder Fehler
  - Tool-Aufrufe Assist-Server-Modus: eigener Endpunkt neben `/api/tools/:name`, z. B. `/api/mcp/:id/tools/:name`
  - `POST /api/session` liefert zusätzlich die Hinweise auf übersprungene Server.
- UI: Zahnrad auf dem Sprachbildschirm öffnet die Einstellungen (eigene Ansicht ohne Router oder Sheet).

## Constraints
- Live-Delegation unterstützt den MCP-Tooltyp (`type: "mcp"`, `server_label`, `server_url`, `headers`, `require_approval`, `allowed_tools`, `server_description`; Freigaben über den Live-Continuation-Flow) – geprüft 2026-11-30, developers.openai.com/api/docs/guides/live-delegation.
- Function-Tool-Namen müssen eindeutig und gültig sein → Tools eigener Server mit Präfix aus dem Server-Slug.
- Die feste Tool-Whitelist im Browser (`web/lib/delegation.ts`) muss eigene Tools erlauben, ohne dass ein Modell-Name einen anderen Endpunkt erreicht.
- Telefonate (`server/phone.ts`) filtern Function-Tools heraus; dort kein Browser für Freigaben.
- Repo ist öffentlich, Deploy per self-hosted Runner auf `main`; Prod-Checkout `~/assist`, Entwicklung in `~/dev/assist`.

## Approaches considered
- **Über Assist-Server (Proxy):** Server holt Tool-Liste, bietet sie als Function-Tools an, führt Aufrufe aus. + Heimnetz-Server, Token bleibt lokal, eigener Guard. − Mehr Code, nicht am Telefon.
- **Direkt über OpenAI (`type: "mcp"`):** + wenig Code, am Telefon nutzbar. − nur öffentliche URLs, Token geht an OpenAI.
- Entscheidung: beide, je Server wählbar (Wunsch des Nutzers).
- Speicher: SQLite gewählt statt JSON-Datei (erweiterbar) oder localStorage (Tokens im Browser, je Gerät verschieden).

## Decisions
1. **Modus je Server** „über Assist-Server“ oder „direkt über OpenAI“.
2. **Bestätigung je Server:** `nie` | `nur schreibende` (Default; Tool ohne `readOnlyHint: true` gilt als schreibend) | `immer`. Proxy-Modus: Bestätigungsablauf wie HA (`confirmation_required` + `action_id`, Ablauf 60 s, frisches „ja“). Direkt-Modus: `require_approval` entsprechend; die Freigabe läuft über den Live-Continuation-Flow nach Sprach-Ja/Nein.
3. **Systemprompt:** ein Freitext-Zusatz, angehängt an Sprach- und Backend-Prompt (auch am Telefon). Zusätzlich erzeugt die App aus Name + Beschreibung aktiver Server einen Abschnitt in beiden Prompts, damit das Sprachmodell weiß, wann es delegiert.
4. **Auth:** optionaler Bearer-Token (`Authorization: Bearer …`), verschlüsselt gespeichert, nie ausgeliefert.
5. **Nicht erreichbar beim Start** (Proxy-Modus, Tool-Liste nicht ladbar, Timeout ca. 3 s): Server überspringen, Gespräch startet, dezenter Hinweis auf dem Sprachbildschirm.
6. **Telefonate:** Prompt-Zusatz und Direkt-Modus-Server gelten; Proxy-Modus-Server nicht. Direkt-Tools mit Bestätigungspflicht werden am Telefon ausgeblendet (`allowed_tools` nur `read_only`, bzw. Server mit „immer“ ganz weg). Hinweis dazu in den Einstellungen.
7. **ha-mcp** bleibt in `.env`, unverändert.
8. **UI-Bibliothek:** shadcn/ui auf Radix, wie im Bestand.

## Glossary
- **Eigener MCP-Server:** in den Einstellungen angelegter MCP-Server (nicht ha-mcp).
- **Assist-Server-Modus (Proxy):** Assist-Server spricht mit dem MCP-Server, Browser leitet Aufrufe weiter.
- **Direkt-Modus:** OpenAI spricht direkt mit dem MCP-Server (`type: "mcp"`).
- **Prompt-Zusatz:** vom Nutzer hinterlegter Text, angehängt an die eingebauten Prompts.
- **Schreibendes Tool:** Tool ohne `readOnlyHint: true`.

