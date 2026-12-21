# Assist – Sprachassistent (PoC)

Sprachassistent für Home Assistant: React/Vite-Frontend, Hono-Server (`server/`), Sprache über die OpenAI Live API (WebRTC), Steuerung über ha-mcp.

## Lokal starten

```
npm install
cp .env.example .env   # Werte eintragen
npm run dev:server     # Server auf :8080
npm run dev:web        # Vite-Dev-Server
```

## Umgebungsvariablen

| Variable | Bedeutung |
|---|---|
| `OPENAI_API_KEY` | OpenAI-API-Key (nur Server) |
| `APP_PASSWORD` | Passwort für den Login |
| `SESSION_SECRET` | Zufallsstring (mind. 32 Zeichen, z. B. `openssl rand -hex 32`) zum Signieren des Session-Cookies |
| `HA_MCP_URL` | URL des ha-mcp-Servers (Streamable HTTP mit geheimem Pfad, z. B. `http://192.168.1.10:8086/<geheimer-pfad>`, siehe unten) |
| `HA_TOKEN` | Optionaler Bearer-Token für ha-mcp selbst (den Home-Assistant-Token hält ha-mcp) |
| `HA_CONFIRM_ENTITIES` | Kommaseparierte Entitäten, die immer Bestätigung brauchen |
| `HA_ENTITY_ALLOWLIST` | Kommaseparierte steuerbare Entitäten (leer = alle) |
| `LIVE_BACKEND_MODEL` | Backend-Modell für Delegation (Default `gpt-6-luna`) |
| `SETTINGS_KEY` | 64 Hex-Zeichen (`openssl rand -hex 32`), verschlüsselt die MCP-Tokens in den Einstellungen; Pflicht. Geht der Schlüssel verloren, müssen die Tokens neu eingetragen werden |
| `DATA_DIR` | Verzeichnis der Datenbank `assist.db` (Default `./data`; im Container das Volume `assist-data` unter `/app/data`) |
| `LIVE_WARM` | `1` (Default): Bereitschafts-Socket zu GPT Live, solange ein Gerät verbunden ist, für schnelleren Sitzungsstart; `0` schaltet ihn ab |
| `PORT` | Port des Servers (Default `8080`) |
| `DEVICE_PORT` | Port des Geräte-Endpunkts `/device/ws` (z. B. `8091`); Pflicht für `docker compose`, im Container und auf dem Host gleich |
| `DEVICE_BIND` | LAN-IP des Hosts, an die `DEVICE_PORT` gebunden wird (z. B. `192.168.178.222`); Pflicht für `docker compose` |

## ha-mcp

`ghcr.io/homeassistant-ai/ha-mcp` im HTTP-Modus (Streamable HTTP) starten und `HA_MCP_URL` auf dessen geheime URL setzen, z. B. `http://192.168.1.10:8086/<geheimer-pfad>`. Der Home-Assistant-Token wird in ha-mcp konfiguriert, nicht in dieser App (Details im ha-mcp-Repository).

## Einstellungen und eigene MCP-Server

In der App (Einstellungen) lassen sich der Systemprompt und eigene MCP-Server pflegen. Sie liegen in `assist.db` im Volume `assist-data` und überleben `docker compose up --build -d`.

Beispiel MyPantry: URL `https://<mypantry>/api/mcp`, Token ist der API-Key aus MyPantry → Profil.

## Sprachgerät (ESPHome)

Der Geräte-Port (`DEVICE_BIND:DEVICE_PORT`) ist nur im LAN veröffentlicht und liefert nur `/device/ws`; alles andere antwortet 404. Port 8080 bleibt unveröffentlicht. `ws://` ohne TLS ist im vertrauten LAN akzeptiert, das Token steht in der URL.

1. In der App unter Einstellungen → Geräte ein Gerät anlegen; die angezeigte Adresse (`ws://<LAN-IP>:<DEVICE_PORT>/device/ws?...`) kommt in die `secrets.yaml` des ESPHome-Geräts. Die IP verwenden, keinen Hostname.
2. Kosten: 0,05 $ je Sitzungsminute. Eine Sitzung läuft nur zwischen Aktivierungswort und Ende des Nachfrage-Fensters.
3. Die Testseite zeigt Aufbau, ersten Ton, Sekunden und Kosten je Sitzung.
4. MyPantry für das Gerät auf Bestätigung „nie“ stellen, sonst fragt das Gerät bei jedem Schreibzugriff nach.

**Logdatei:** Jedes Geräte-Gespräch schreibt eine JSON-Zeile nach `DATA_DIR/conversations.log` (Gerät, Start/Ende, berechnete und Wanduhr-Sekunden, `openMs`, `setupMs`, `firstOutputMs`, Pegel, Endegrund, `warm`, Runden mit Werkzeugzeiten). Ansehen: `docker compose exec assist tail -n 5 /app/data/conversations.log`.

**Messlauf:** `node scripts/bench.ts --env .env.preview [--runs 3] [--backend gpt-6-sol] [--effort low] [--szenario aufbau|fragen|alle]` führt Gespräche gegen die echte OpenAI-API (kostet Sitzungsminuten) und gibt Median/Minimum/Maximum je Messwert aus; Ergebnisse in `docs/specs/0007-schneller-start-und-werkzeuge/messwerte.md`. `LIVE_WARM=0 node scripts/bench.ts …` misst ohne Bereitschafts-Socket.

Gemessene Abweichung: Der Sitzungsaufbau dauert 0,85–1,6 s statt des Ziels < 500 ms (Ursache: Aufbau bei OpenAI).

## Bestätigungsregeln

Immer mit Bestätigung (Ablauf nach 60 s): Schlösser (`lock`), Alarmanlage (`alarm_control_panel`), Garagen-/Tor-Covers (`device_class` `garage` oder `gate`). HA-Skripte, -Szenen oder -Automationen, die indirekt etwas entriegeln, müssen in `HA_CONFIRM_ENTITIES` eingetragen werden – ebenso `button.*`-, `switch.*`- oder `input_boolean.*`-Entitäten, die Türen oder Summer öffnen (z. B. Türöffner einer Gegensprechanlage).

## Docker (Linux-Host)

```
cp .env.example .env   # ausfüllen
docker compose up --build -d
docker compose exec assist node -e "fetch('http://localhost:8080/').then(r=>console.log(r.status))"                     # 200
docker compose exec assist node -e "fetch('http://localhost:8080/api/session',{method:'POST'}).then(r=>console.log(r.status))"   # 401
docker compose exec assist id -u              # ungleich 0
docker image inspect $(docker compose images -q assist)   # keine Secrets in Env
```

`.env` wird nicht ins Image kopiert, sondern nur zur Laufzeit übergeben.

### Automatisches Deployment

`.github/workflows/ci.yml` läuft bei jedem Push auf `main` (außer wenn nur `docs/`, `CLAUDE.md` oder `README.md` geändert wurden): Typecheck und Unit-Tests auf GitHub, danach ein `repository_dispatch` an `swdhomelab/deploy` (Secret `DEPLOY_DISPATCH_TOKEN`). Der Org-Runner führt dort `deploy.sh` aus: `git reset --hard` auf den Commit in `/home/stefan/assist`, `docker compose build --pull assist`, `docker compose up -d`. `.env` und das Volume `assist-data` bleiben unangetastet. Deploys beobachten: `gh run list -R swdhomelab/deploy`.

### Vorschau auf dem iPhone

`scripts/preview.sh` startet den Prod-Build auf Port 3215 (`PREVIEW_PORT`) mit `.env.preview` (Kopie der `.env`, `SETTINGS_KEY` neu erzeugen) und `DATA_DIR=./data-preview` und gibt eine https-URL (Cloudflare Quick-Tunnel) aus. Beenden mit `scripts/preview.sh stop`.

## Cloudflare Tunnel

`docker compose` startet `cloudflared` gleich mit.

1. Im Cloudflare-Dashboard unter *Zero Trust → Networks → Tunnels* einen Tunnel anlegen (Connector: Docker) und den Wert nach `--token` als `CLOUDFLARE_TUNNEL_TOKEN` in die `.env` eintragen.
2. Im Tunnel einen *Public Hostname* anlegen, z. B. `assist.example.com`, Service `HTTP` → `assist:8080` (Name des Compose-Services, nicht `localhost`).
3. `docker compose up -d` – im Dashboard muss der Tunnel auf *Healthy* stehen.

**Sicherheit:** Der App-Container veröffentlicht Port 8080 nicht (nur den Geräte-Port, siehe Sprachgerät); erreichbar ist er nur über `cloudflared` im Compose-Netz. Das ist Absicht: Der Login-Schutz (5 Fehlversuche → 15 Min Sperre) vertraut dem Header `CF-Connecting-IP`; direkt erreichbar könnte er gefälscht werden. Prüfen auf dem Server geht nur aus dem Container heraus (siehe Docker-Befehle oben).

## Test am Handy

Siehe [docs/superpowers/plans/2026-10-29-poc-verification.md](docs/superpowers/plans/2026-10-29-poc-verification.md).
