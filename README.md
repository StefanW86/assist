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
| `PORT` | Port des Servers (Default `8080`) |

## ha-mcp

`ghcr.io/homeassistant-ai/ha-mcp` im HTTP-Modus (Streamable HTTP) starten und `HA_MCP_URL` auf dessen geheime URL setzen, z. B. `http://192.168.1.10:8086/<geheimer-pfad>`. Der Home-Assistant-Token wird in ha-mcp konfiguriert, nicht in dieser App (Details im ha-mcp-Repository).

## Einstellungen und eigene MCP-Server

In der App (Einstellungen) lassen sich der Systemprompt und eigene MCP-Server pflegen. Sie liegen in `assist.db` im Volume `assist-data` und überleben `docker compose up --build -d`.

Beispiel MyPantry: URL `https://<mypantry>/api/mcp`, Token ist der API-Key aus MyPantry → Profil.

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

`.github/workflows/deploy.yml` läuft bei jedem Push auf `main` (oder manuell) auf einem self-hosted Runner mit Label `assist` auf dem Server: `git reset --hard` auf den gepushten Commit in `/home/stefan/assist`, `docker compose up --build -d`, Healthcheck im Container auf Port 8080, alte Images aufräumen. Die `.env` bleibt dabei unangetastet.

Das Repo ist öffentlich und der Runner läuft im Heimnetz: Unter *Settings → Actions → General* „Require approval for all external contributors“ einstellen, damit Workflows aus Fork-PRs nie ungefragt auf dem Server laufen.

### Vorschau auf dem iPhone

`scripts/preview.sh` startet den Prod-Build auf Port 3215 (`PREVIEW_PORT`) mit `.env.preview` (Kopie der `.env`, `SETTINGS_KEY` neu erzeugen) und `DATA_DIR=./data-preview` und gibt eine https-URL (Cloudflare Quick-Tunnel) aus. Beenden mit `scripts/preview.sh stop`.

## Cloudflare Tunnel

`docker compose` startet `cloudflared` gleich mit.

1. Im Cloudflare-Dashboard unter *Zero Trust → Networks → Tunnels* einen Tunnel anlegen (Connector: Docker) und den Wert nach `--token` als `CLOUDFLARE_TUNNEL_TOKEN` in die `.env` eintragen.
2. Im Tunnel einen *Public Hostname* anlegen, z. B. `assist.example.com`, Service `HTTP` → `assist:8080` (Name des Compose-Services, nicht `localhost`).
3. `docker compose up -d` – im Dashboard muss der Tunnel auf *Healthy* stehen.

**Sicherheit:** Der App-Container veröffentlicht keinen Port; erreichbar ist er nur über `cloudflared` im Compose-Netz. Das ist Absicht: Der Login-Schutz (5 Fehlversuche → 15 Min Sperre) vertraut dem Header `CF-Connecting-IP`; direkt erreichbar könnte er gefälscht werden. Prüfen auf dem Server geht nur aus dem Container heraus (siehe Docker-Befehle oben).

## Test am Handy

Siehe [docs/superpowers/plans/2026-10-29-poc-verification.md](docs/superpowers/plans/2026-10-29-poc-verification.md).
