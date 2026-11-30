# 0001 – Spec: Einstellungen für eigene MCP-Server und Systemprompt

- **Status:** In Progress · **Datum:** 2026-11-30
- **Quelle:** [Plan 0001](../plans/0001-custom-mcp-und-systemprompt.md) · **Fortschritt:** [tasks.json](0001-custom-mcp-und-systemprompt.tasks.json)
- **Größe:** groß (9 Aufgaben, 4 Schichten DB/Server/UI/Deploy, ≈ 1500 Zeilen, externe Integration OpenAI-MCP) → Orchestrator + Subagenten
- **Umsetzung:** Skill `stefan:implement`, Branch `feature/0001-custom-mcp-und-systemprompt` von `main`, Repo `~/dev/assist` (nie im Prod-Checkout `~/assist`)
- **Vorab vom Nutzer:**
  - Vor dem Merge: `SETTINGS_KEY` in der Prod-`.env` `~/assist/.env` ergänzen (`openssl rand -hex 32`).
  - Zur Abnahme: MyPantry-API-Key mit Schreibrecht (MyPantry → Profil → KI-Zugang).
  - Für die Vorschau (T09): `.env.preview` aus der Prod-`.env` kopieren. Claude darf das mit Zustimmung selbst tun.

## 1. Umfang
In der App kommt eine Einstellungsansicht dazu. Dort pflegt der Nutzer eigene MCP-Server und einen Zusatz zum Systemprompt. Pro Server gibt es zwei Modi: Der Assist-Server ruft den MCP-Server auf (Proxy), oder OpenAI ruft ihn direkt auf (`type: "mcp"`). Pro Server wird außerdem festgelegt, wann per Sprache nachgefragt wird. Erstes Ziel ist MyPantry.

**Nicht im Umfang:**
- OAuth
- beliebige Header (nur Bearer-Token)
- ha-mcp in die Einstellungen verschieben
- mehrere Nutzer
- Auswahl einzelner Tools je Server
- Android und iPad

**Bewusst akzeptierte Risiken:**
- Im Proxy-Modus darf der angemeldete Nutzer beliebige URLs vom Assist-Server aus abrufen lassen (SSRF). Es gibt nur einen Nutzer, das ist sein eigenes Netz.
- Im Direkt-Modus geht der Token an OpenAI. Das ist so gewählt.
- Bei gleichzeitigem Bearbeiten gewinnt der letzte Speichervorgang.

## 2. Stack, Plattformen, Struktur
- **Bestand:** Node 26 (`node server/index.ts`, Type-Stripping), Hono 4, React 19 + Vite 8 + Tailwind 4, shadcn/ui („new-york“, Radix, lucide), `@modelcontextprotocol/sdk` 1.32, `openai` 7.45, Vitest 5.
- **Neu:**
  - `node:sqlite` (`DatabaseSync`, eingebaut, keine Abhängigkeit)
  - `@playwright/test` 1.65.1
  - shadcn-Komponenten: Switch, Select, Textarea, Label, RadioGroup, AlertDialog, Badge (`npx shadcn@latest add …`)
  - `lucide-react` (Icon-Bibliothek laut `components.json`)
- **Plattformen:** iPhone (Safari) und Desktop-Browser.
- **Test-Geräte:** Playwright-Projekte `desktop` (Chromium 1440×900) und `iphone` (`devices['iPhone 15']`, WebKit, Touch). Nur Dunkel-Theme.
- **Browser:** Der Browser läuft per Docker (`mcr.microsoft.com/playwright:v1.65.1-noble`, `run-server`, `--network host`), weil auf dem Host Chromium-Bibliotheken fehlen.

Projektstruktur (neu in **fett**):
```
server/            app.ts, live.ts, prompt.ts, phone.ts, auth.ts, config.ts, index.ts, *.test.ts
  ha/              guard.ts, routes.ts (HA-Werkzeuge)
  **mcp/**         client.ts (generischer MCP-Client), proxy.ts (Proxy-Tools), approval.ts (Direkt-Freigaben)
  **settings/**    store.ts (SQLite + Verschlüsselung), routes.ts (/api/settings…), validate.ts
web/
  components/      VoiceScreen.tsx …, **settings/** (SettingsScreen, ServerList, ServerForm, PromptForm …), ui/ (shadcn)
  lib/             api.ts, live.ts, delegation.ts, **settings.ts** (API-Aufrufe)
**e2e/**           *.spec.ts, fixtures/mcp-server.ts (Test-MCP-Server), start-app.ts, helpers.ts
**scripts/**       check.sh, preview.sh
```

| Zweck | Befehl |
|---|---|
| Install | `npm ci` |
| Dev (Port 8080 + Vite) | `npm run dev:server` / `npm run dev:web` |
| Alle Tests / Einzeltest | `npm test` / `npx vitest run server/settings/store.test.ts` |
| Lint / Typecheck | – (kein Linter im Projekt) / `npm run typecheck` (`tsc --noEmit`) |
| Build | `npm run build` |
| E2E | `npm run e2e -- --project=desktop e2e/settings.spec.ts` (setzt Browser-Container voraus, siehe `scripts/check.sh`) |
| Prüfen (Typecheck, Unit, E2E, nur Fehler + Zusammenfassung) | `scripts/check.sh [e2e-dateien…]` |

## 3. Datenmodell
SQLite-Datei `${DATA_DIR:-./data}/assist.db`. Das Schema wird beim Start per `CREATE TABLE IF NOT EXISTS` angelegt.
```sql
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);           -- key 'prompt_addition'
CREATE TABLE mcp_servers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,      -- 1–40 Zeichen, getrimmt
  url TEXT NOT NULL,                             -- http(s)
  description TEXT NOT NULL,                     -- 1–300 Zeichen
  token_enc TEXT,                                -- AES-256-GCM: base64(iv|tag|ciphertext), NULL = kein Token
  mode TEXT NOT NULL CHECK (mode IN ('proxy','direct')),
  confirm TEXT NOT NULL DEFAULT 'writes' CHECK (confirm IN ('never','writes','always')),
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
```
Den Schlüssel liefert `SETTINGS_KEY` (64 Hex-Zeichen = 32 Byte, Pflicht). Fehlt er oder ist er ungültig, bricht der Start mit einer Meldung ab (wie bei `SESSION_SECRET`).

## 4. Schnittstellen
Alle Routen liegen hinter `requireAuth` (401 ohne Session). JSON, `bodyLimit` 64 KB wie bisher.

| Route | Eingabe | Ausgabe |
|---|---|---|
| `GET /api/settings` | – | `{ prompt: string, servers: ServerView[] }` |
| `PUT /api/settings/prompt` | `{ prompt }` (≤ 4000) | 204 · 400 `{ errors: { prompt } }` |
| `POST /api/settings/servers` | `ServerInput` | 201 `ServerView` · 400 `{ errors: {feld: text} }` |
| `PUT /api/settings/servers/:id` | `ServerInput` (`token`: fehlt = behalten, `null` = entfernen, String = ersetzen) | 200 `ServerView` · 400 · 404 |
| `DELETE /api/settings/servers/:id` | – | 204 · 404 |
| `POST /api/settings/servers/test` | `{ url, token?, id? }` (ohne `token` und mit `id`: gespeicherter Token) | `{ ok: true, tools: {name, readOnly}[] }` · `{ ok: false, error: text }` |
| `POST /api/session` (geändert) | `{ sdp }` | `{ sdp, id, unreachable: string[] }` (Namen übersprungener Proxy-Server) |
| `POST /api/mcp/tools/:name` (neu) | Argumente | Tool-Ergebnis · `{ status: "confirmation_required", action_id, description }` · `{ error }` |
| `POST /api/mcp/approval` (neu) | `{ server_label, name, arguments }` | `{ approve: boolean, reason?: string }` |
| `POST /api/tools/confirm_action` (bestehend) | `{ action_id }` | führt jetzt HA- **und** MCP-Aktionen aus |

- `ServerView = { id, name, url, description, mode, confirm, enabled, hasToken }`. Der Token wird nie ausgeliefert.
- `ServerInput = { name, url, description, token?, mode, confirm, enabled }`.

## 5. Anforderungen
**Einstellungen**
- **REQ-01** Speichern, Ändern, Löschen und Ein-/Ausschalten eigener MCP-Server über die API bleibt über einen Neustart des Servers erhalten.
- **REQ-02** Validierung mit Fehlertext je Feld:
  - Name: Pflicht, 1–40 Zeichen, eindeutig ohne Groß-/Kleinschreibung. Texte: „Bitte einen Namen angeben (höchstens 40 Zeichen).“ bzw. „Es gibt schon einen Server mit diesem Namen.“
  - URL: Pflicht, `http://` oder `https://`. Text: „Bitte eine gültige http(s)-Adresse angeben.“
  - Beschreibung: Pflicht, 1–300 Zeichen. Text: „Bitte beschreiben, wofür der Server da ist.“
  - Token: höchstens 4096 Zeichen.
  - `mode` und `confirm`: nur die erlaubten Werte.
- **REQ-03** Der Direkt-Modus verlangt `https://` und einen öffentlichen Host. Abgelehnt werden `localhost`, `*.local`, IP-Literale aus 10/8, 172.16/12, 192.168/16, 127/8, 169.254/16, `::1` und `fc00::/7`. Fehlertext am Modus: „Braucht eine öffentliche https-Adresse. Für 192.168.… „Über Assist-Server“ wählen.“
- **REQ-04** Der Token wird verschlüsselt gespeichert und von keiner Route ausgegeben, auch nicht in Logs. Die UI zeigt nur „Gesetzt“ mit „Ersetzen“ und „Entfernen“. Ein leer gelassenes Feld beim Bearbeiten behält den Token.
- **REQ-05** Der Prompt-Zusatz hat höchstens 4000 Zeichen. Leer heißt: nichts wird angehängt.
- **REQ-06** „Verbindung testen“ verbindet sich mit den Formularwerten (auch ungespeichert) per MCP und listet die Tools (Name, liest/schreibt). Ein Tool gilt als lesend nur mit `annotations.readOnlyHint === true`. Timeout 5 s. Fehlertexte:
  - 401/403: „Server antwortet mit <code> – Token prüfen.“
  - Timeout: „Keine Antwort innerhalb von 5 s.“
  - DNS/Netz: „Server nicht erreichbar.“
  - sonst: „Verbindung fehlgeschlagen (<Status oder Meldung>).“

  Speichern geht auch ohne erfolgreichen Test.
- **REQ-07** Änderungen wirken erst beim nächsten Gesprächsstart. Ein laufendes Gespräch nutzt die Konfiguration seines Starts.

**Prompts**
- **REQ-08** Der Prompt-Zusatz wird unter der Überschrift `# Hinweise des Nutzers` ans Ende des Sprach-Prompts (`instructions`) und des Backend-Prompts (`delegation.responses.instructions`) gehängt, auch bei Telefonaten. Die eingebauten Texte bleiben davor unverändert.
- **REQ-09** Für jeden aktiven, in der Session verfügbaren eigenen Server enthalten beide Prompts eine Zeile `- <Name>: <Beschreibung>` unter `# Weitere Dienste`. Der Sprach-Prompt delegiert, wenn der Nutzer etwas aus diesen Diensten möchte. Der Backend-Prompt verweist auf die Bestätigungsregeln (gleiches Verhalten wie bei HA: `confirmation_required` → nachfragen, `confirm_action` nur nach frischem Ja).

**Proxy-Modus (Assist-Server)**
- **REQ-10** Beim Gesprächsstart lädt der Server parallel die Tool-Listen aller aktiven Proxy-Server, je mit 3 s Timeout. Jedes Tool wird als Function-Tool `m<id>_<toolname>` angeboten, mit Beschreibung und Eingabeschema des MCP-Tools (`strict: false`). Tools mit einem Namen außerhalb `^[A-Za-z0-9_-]+$` oder mit einem Gesamtnamen über 64 Zeichen werden ausgelassen.
- **REQ-11** Ein nicht erreichbarer Proxy-Server wird übersprungen, das Gespräch startet trotzdem (HA und Websuche bleiben). Die Antwort von `/api/session` nennt ihn in `unreachable`. Der Sprachbildschirm zeigt bis zum Gesprächsende den Hinweis „<Name> nicht erreichbar“ (bei mehreren: kommagetrennt).
- **REQ-12** Der Browser leitet nur Function-Calls weiter, deren Name `^m\d+_[A-Za-z0-9_-]+$` entspricht, und zwar an `POST /api/mcp/tools/<name>` (URL-kodiert). Der Server ermittelt Server und Tool und lehnt mit `{ error: "unknown_tool" }` ab, wenn der Server fehlt, deaktiviert ist, nicht im Proxy-Modus läuft oder das Tool nicht kennt.
- **REQ-13** Bestätigung im Proxy-Modus:
  - `confirm=always`: jedes Tool braucht Bestätigung.
  - `confirm=writes`: jedes Tool ohne `readOnlyHint: true` braucht Bestätigung.
  - `confirm=never`: kein Tool braucht Bestätigung.

  Bestätigungspflichtige Aufrufe liefern `{ status: "confirmation_required", action_id, description: "<Server>: <tool>" }` und laufen erst über `confirm_action` nach frischem Ja. Es gelten dieselben Regeln wie bei HA (60 s Ablauf, „nein“ verwirft, ein Ja bestätigt eine Aktion), mit demselben `ConfirmationStore`.
- **REQ-14** Fehler des MCP-Servers beim Aufruf (`isError`, Netz) liefern `{ error: <Text> }`. Der Assistent sagt dann, dass es nicht geklappt hat. Eine kaputte Verbindung wird beim nächsten Aufruf neu aufgebaut.

**Direkt-Modus (OpenAI)**
- **REQ-15** Aktive Direkt-Server gehen als `{ type: "mcp", server_label: "m<id>", server_url, server_description: <Beschreibung>, headers?: { Authorization: "Bearer …" } }` in `delegation.responses.tools`. `require_approval` hängt von `confirm` ab:
  - `never`: `"never"`
  - `always`: `"always"`
  - `writes`: `{ never: { read_only: true } }` (alle übrigen Tools fallen auf den Standard `always`)
- **REQ-16** Kommt ein `mcp_approval_request` (im `response.event`-Umschlag als `response.output_item.done`), fragt der Browser `POST /api/mcp/approval`.
  - Ohne offene Freigabe für genau diesen Aufruf (Server, Tool, kanonisch sortierte Argumente) legt der Server eine an und antwortet `approve: false` mit `reason` „confirmation_required: <Server>: <tool>. Frage den Nutzer. Stimmt er frisch zu, stelle denselben Aufruf erneut.“
  - Gibt es eine offene Freigabe, die nach den Regeln aus REQ-13 bestätigt ist, kommt `approve: true`.
  - Der Browser sendet `response.item.create` mit `{ type: "mcp_approval_response", approval_request_id, approve, reason? }` und danach `response.create`, genau wie bei `function_call_output`.
- **REQ-17** Telefonat:
  - Proxy-Server entfallen, Direkt-Server bleiben, Prompt-Zusatz und Dienste-Liste gelten.
  - Da niemand Freigaben zurückmeldet, gilt für Direkt-Server am Telefon: `confirm=never` → `require_approval: "never"`; `confirm=writes` → `allowed_tools: { read_only: true }` und `require_approval: "never"`; `confirm=always` → Server entfällt.
  - Die Einstellungen weisen am Modus darauf hin („Nicht bei Telefonaten“ bzw. „Auch bei Telefonaten“).

**UI**
- **REQ-18** Ein Zahnrad-Button oben rechts auf dem Sprachbildschirm (44×44, `aria-label="Einstellungen"`) öffnet die Einstellungen. Navigation per `location.hash`: `#settings`, `#settings/server/<id>`, `#settings/server/new`. „Zurück“ (Pfeil bzw. „Zum Gespräch“) und Browser-Zurück funktionieren. Während eines Gesprächs bleibt die Einstellungsansicht erreichbar, das Gespräch läuft weiter.
- **REQ-19** Einstellungen, iPhone:
  - Prompt-Bereich mit Zeichenzähler „n / 4000“ und „Speichern“ (deaktiviert ohne Änderung).
  - Darunter die Serverliste als Karten (Name mit Statuspunkt, Host+Pfad, Badges Modus/Bestätigung, Switch „<Name> aktiv“). Ein Tap auf die Karte außerhalb des Switch öffnet das Formular. Der Switch speichert sofort.
  - „Hinzufügen“ öffnet ein leeres Formular. Leerzustand mit „Server hinzufügen“.
  - Hinweis „Home Assistant ist fest eingerichtet …“. „Abmelden“ unten.
- **REQ-20** Einstellungen, Desktop (≥ 1024 px): links Prompt und Serverliste, rechts das Formular des gewählten bzw. neuen Servers. Ohne Auswahl rechts ein Hinweis „Server wählen oder hinzufügen“.
- **REQ-21** Formular:
  - Felder: Name, URL, Beschreibung (Hinweis „Sagt dem Assistenten, wann er diesen Server nutzt.“), Bearer-Token (neu: Passwortfeld „optional“; gespeichert: „Gesetzt“ + Ersetzen/Entfernen), Verbindung (RadioGroup mit zwei Karten und Erklärtexten wie im Artboard), Bestätigung (Select „Nie“ / „Nur schreibende Werkzeuge“ / „Immer“), beim Bearbeiten Aktiv-Switch.
  - Testbereich mit Ergebnis: grün „Verbunden · n Werkzeuge“, „x lesend, y schreibend“, die ersten 8 Tools mit Tag liest/schreibt, „Alle n anzeigen“. Rot: Fehlertext aus REQ-06.
  - Fehler je Feld unter dem Feld (rot, `aria-invalid`).
  - Speichern führt zurück zur Liste (iPhone) bzw. aktualisiert die Liste (Desktop).
  - „Server löschen“ öffnet einen Bestätigungsdialog „<Name> löschen?“ mit Abbrechen/Löschen.
- **REQ-22** Bedienelemente mindestens 44 px hoch auf dem iPhone, kein seitliches Scrollen bei 390 px. Alle Bedienelemente kommen aus shadcn/ui.

## 6. UI
- **Design:** https://claude.ai/artifact/SrxJBkA4H26Nc8keFyQhhv#page-p0001
- **Stil:** bestehende Tokens aus `web/index.css` (nur dunkel).
  - Hintergrund `#02060f`; Einstellungen ohne Verlauf; Kopfzeile `rgba(5,13,31,.9)` mit Rand `--border`.
  - Text `#cfe3ff`, Nebentext `#7fb6ff`, Primär `#2a7bff`, Akzent `#5fb0ff`, Fehler `#ff6b7a` (Text `#ff8f9a`).
  - Karten `--secondary` mit Rand `--border`. Radius 8 px (Karten 8, Panel Desktop 12).
  - `system-ui`. Abschnittstitel 12 px, Großbuchstaben, `tracking-[0.3em]`.
  - Statuspunkt grün `#5fd39a`, Warnung amber (Rand `rgba(255,180,90,.45)`, Text `#ffcf8f`). Tag „schreibt“ amber, „liest“ blau.
- **Komponenten:**
  - Button (bestehend), Input (bestehend), Textarea, Label, Switch (Server aktiv), RadioGroup (Modus, als Karten gestylt), Select (Bestätigung), AlertDialog (Löschen), Badge (Modus/Bestätigung/Tags).
  - Icons lucide: `Settings`, `ChevronLeft`, `Plus`, `Lock`, `Info`, `TriangleAlert`, `Server`.
- **Ansichten:**
  - Sprachbildschirm (`project/Main.dc.html`): Zahnrad rechts in der Statuszeile. Hinweis-Pille amber unter der Statuszeile, nur bei `unreachable`.
  - Einstellungen iPhone (`project/iphone-settings.dc.html`): Kopfzeile mit Zurück + „Einstellungen“. Abschnitte Systemprompt und MCP-Server.
  - Leerzustand (`project/iphone-settings-empty.dc.html`): gestrichelte Box, Icon, „Noch keine eigenen Server“, Erklärtext, Button „Server hinzufügen“.
  - Server bearbeiten (`project/iphone-server-edit.dc.html`): Kopfzeile mit Name und Aktiv-Switch, Formular, Testbereich, „Speichern“ (primär, volle Breite), „Server löschen“ (Rahmen rot).
  - Neuer Server mit Fehlern (`project/iphone-server-error.dc.html`): Feldfehler, Modus-Fehler, Testfehler-Box rot (`role="alert"`), Hinweis „Speichern geht auch ohne erfolgreichen Test.“
  - Desktop (`project/desktop-settings.dc.html`): Kopfzeile „Zum Gespräch“, zwei Spalten (links max. 420 px, rechts Panel), Formularfelder paarweise im Raster, Aktionen rechts unten „Verwerfen“ / „Speichern“, „Löschen“ oben rechts im Panel.
  - Löschdialog (`project/desktop-delete.dc.html`): AlertDialog 440 px, Text „Der Server und sein gespeicherter Token werden entfernt. …“, Löschen rot.
  - Laden: Buttons zeigen während Anfragen „…“ und sind deaktiviert. Netzwerkfehler: `role="alert"`-Zeile mit Text.

## 7. Builder-Entscheidungen
| Thema | Entscheidung | Grund |
|---|---|---|
| DB-Zugriff | `node:sqlite` `DatabaseSync`, kein ORM | zwei Tabellen; Alternative `better-sqlite3` bräuchte natives Build im Docker-Image |
| Verschlüsselung | `node:crypto` AES-256-GCM, zufälliger IV je Wert | Standard, authentifiziert |
| MCP-Client | `server/ha/client.ts` wird zu `server/mcp/client.ts` (`callTool`, `listTools`, Header optional); HA nutzt ihn weiter | eine Implementierung für alle MCP-Verbindungen |
| Bestätigungen | `ConfirmationStore` speichert statt `PendingAction` `{ description, run: () => Promise<unknown> }`; `confirm_action` ruft `run` | ein Ja-Mechanismus für HA, Proxy und Direkt |
| Tool-Präfix | `m<id>_` mit numerischer Server-ID | kurz, stabil bei Umbenennung, im Browser per Regex prüfbar |
| Tool-Cache | Proxy-Tool-Listen im Speicher je Server-ID und `updated_at`, gefüllt beim Sessionstart; fehlt der Eintrag bei einem Aufruf, wird neu gelistet | `readOnlyHint` wird zum Bestätigen gebraucht |
| Navigation | `location.hash` statt Router | drei Zustände, Browser-Zurück funktioniert ohne Abhängigkeit |
| Datenpfad | `DATA_DIR` (Default `./data`), Docker-Volume `assist-data:/app/data` | Daten überleben `docker compose up --build` |
| E2E-Isolation | zwei App-Instanzen (je Playwright-Projekt eigener Port und `DATA_DIR`), Servernamen mit Zufallssuffix, Aufräumen in `afterEach` | Prompt ist global; Geräte laufen parallel |
| Test-MCP-Server | `e2e/fixtures/mcp-server.ts` mit SDK `McpServer` + Streamable HTTP, Token `e2e-token`, Tools `liste_lesen` (readOnly), `artikel_hinzufuegen`, `artikel_entfernen` | E2E ohne Fremddienst |
| Vorschau | `scripts/preview.sh`: Prod-Build auf Port 3215 mit `.env.preview` und eigenem `DATA_DIR`, dazu Cloudflare Quick-Tunnel (`docker run cloudflare/cloudflared tunnel --url`) für https | iPhone braucht https für Mikrofon und `Secure`-Cookie |

**Annahmen ohne Spike-Beleg** (Doku belegt die Felder; das Verhalten wird in T07/T08 per Integrationstest gegen die Live-API geprüft, falls `OPENAI_API_KEY` in `.env` vorhanden ist, sonst bei der Abnahme):
1. `type: "mcp"` wird in `delegation.responses.tools` einer Live-Session angenommen.
2. `mcp_approval_request` kommt im Browser als `response.event` → `response.output_item.done`, und `mcp_approval_response` per `response.item.create` setzt fort.
3. Nach `approve: false` mit `reason` fragt das Backend-Modell den Nutzer und stellt den Aufruf erneut.
4. Tools ohne `readOnlyHint` fallen bei `{ never: { read_only: true } }` auf „Freigabe nötig“.

## 8. Tests
**Seams:**
- Hono-App über `createApp(deps).request(...)`: Settings-Routen, `/api/session`, `/api/mcp/*`, `/api/tools/confirm_action`
- `buildSessionConfig(config, settings)`
- `createDelegationHandler`
- E2E über die Oberfläche

Ebenen:
- **Unit:** Validierung, Verschlüsselung, Prompt-Bau, Delegation-Handler.
- **Integration:** Routen gegen echte SQLite in einem `mkdtemp`-Verzeichnis je Test und gegen den Test-MCP-Server (In-Process auf Port 0). Gefälscht wird nur `LiveClient` (OpenAI).
- **E2E:** Playwright gegen den Prod-Build (`npm run build` + `node server/index.ts`) auf den Projekten `desktop` und `iphone`. Login mit `APP_PASSWORD=e2e-pass`. Es sind keine echten OpenAI- oder HA-Aufrufe nötig, weil E2E kein Gespräch startet.

Testdaten: Jeder Test legt eigene Server mit Namen `E2E <Zufall>` an und löscht sie in `afterEach`. Nur `e2e/prompt.spec.ts` ändert den Prompt (seriell, stellt den alten Wert wieder her). Den Leerzustand testet `page.route` auf `GET /api/settings`.

## 9. Aufgaben
| ID | Titel | Abhängig | Datei |
|---|---|---|---|
| T01 | Fundament: Typecheck, Playwright per Docker, Test-MCP-Server, Prüfskript | – | [T01](0001-custom-mcp-und-systemprompt/T01.md) |
| T02 | Settings-Store (SQLite, Verschlüsselung) und Settings-API | T01 | [T02](0001-custom-mcp-und-systemprompt/T02.md) |
| T03 | Einstellungsansicht: Navigation, Prompt, Serverliste, Leerzustand | T02 | [T03](0001-custom-mcp-und-systemprompt/T03.md) |
| T04 | Server-Formular: Anlegen, Bearbeiten, Token, Löschen | T03 | [T04](0001-custom-mcp-und-systemprompt/T04.md) |
| T05 | Verbindung testen: MCP-Client mit `listTools`, Test-Route, Ergebnis im Formular | T04 | [T05](0001-custom-mcp-und-systemprompt/T05.md) |
| T06 | Prompt-Zusatz und Dienste-Liste in Session und Telefonat | T02 | [T06](0001-custom-mcp-und-systemprompt/T06.md) |
| T07 | Proxy-Modus: Tools in der Session, Aufruf, Bestätigung, Hinweis „nicht erreichbar“ | T05, T06 | [T07](0001-custom-mcp-und-systemprompt/T07.md) |
| T08 | Direkt-Modus: MCP-Tool in der Delegation, Freigaben, Telefonat | T07 | [T08](0001-custom-mcp-und-systemprompt/T08.md) |
| T09 | Deploy: Volume, `SETTINGS_KEY`, Dockerfile, README, Vorschau-Skript | T08 | [T09](0001-custom-mcp-und-systemprompt/T09.md) |

## 10. Offene Punkte
keine
