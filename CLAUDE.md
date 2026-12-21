# Assist

Sprachassistent: React/Vite (`web/`), Hono-Server (`server/`, Node 26), OpenAI Live, MCP. Entwicklung nur in `~/dev/assist`; `~/assist` ist der Prod-Checkout (Deploy per Push auf `main`, nicht bei reinen Änderungen an `docs/`, `CLAUDE.md`, `README.md`: CI → `swdhomelab/deploy`, beobachten mit `gh run list -R swdhomelab/deploy`).

| Zweck | Befehl |
|---|---|
| Install / Tests / Typecheck / Build | `npm ci` / `npm test` / `npm run typecheck` / `npm run build` |
| E2E (ein Gerät) | `npm run e2e -- --project=iphone e2e/<datei>` |
| Prüfen (Typecheck, Unit, E2E) | `scripts/check.sh [e2e-dateien]` |

- E2E: Browser per Docker (`mcr.microsoft.com/playwright:v1.65.1-noble`, startet `scripts/check.sh`), App-Instanzen je Gerät mit eigenem Port/`DATA_DIR` (`E2E_PORT`, `E2E_MCP_PORT`, `E2E_LIVE_PORT` Fake-Live 3214, `E2E_DEVICE_PORT` Geräte-Port 3220, iphone +1, `PW_PORT`). Kein Linter im Projekt.
- Geräte: `desktop` (Chromium 1440×900), `iphone` (WebKit); nur Dunkel; Ansicht `#timer` (Timer, Wecker, Radio) nur für `desktop` entworfen. Design: https://claude.ai/artifact/SrxJBkA4H26Nc8keFyQhhv
- Vorschau: `scripts/preview.sh` (Prod-Build Port 3215 + https-Quick-Tunnel, braucht `.env.preview`, Daten in `data-preview/`), stoppen `scripts/preview.sh stop`.
- Geräte-Weg: ESPHome-Gerät per `ws://` auf `DEVICE_BIND:DEVICE_PORT` (`/device/ws`, nur LAN); Bereitschafts-Socket zu GPT Live (`LIVE_WARM=0` schaltet ihn ab); Tests mit Fake-Gerät und Fake-Live.
- Logdatei je Geräte-Gespräch: `DATA_DIR/conversations.log`. Messlauf `node scripts/bench.ts --env .env.preview` nutzt die echte API und kostet Sitzungsminuten.
- Integration: main, merge
- Timer/Wecker klingeln über `{"type":"ring"}` am Geräte-Port, nie über eine Live-Sitzung; Firmware-Komponente `va_pipecat` liegt im Fork `~/dev/pipecat-homeassistant` (dort nur im eigenen Worktree arbeiten).
- Nicht im Umfang: OAuth für MCP, Android/iPad, mehrere Nutzer, TLS auf dem Geräte-Port, eigene Sprachkette. Akzeptiert: `ws://` mit Token in der URL im LAN, SSRF durch eingeloggten Nutzer (Proxy-Modus), Token an OpenAI im Direkt-Modus.
