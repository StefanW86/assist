import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [port, devicePort, livePort] = process.argv.slice(2);
if (!port || !devicePort || !livePort) throw new Error("Argumente erwartet: Port, Geräte-Port, Live-Port");

Object.assign(process.env, {
  PORT: port,
  DEVICE_PORT: devicePort,
  DEVICE_BIND: "127.0.0.1",
  OPENAI_LIVE_WS_URL: `ws://127.0.0.1:${livePort}/v1/live/sessions`,
  LIVE_WARM: "0",
  APP_PASSWORD: "e2e-pass",
  OPENAI_API_KEY: "sk-e2e-dummy",
  SESSION_SECRET: "e2e-session-secret-e2e-session-secret",
  HA_MCP_URL: "http://127.0.0.1:1/mcp",
  SETTINGS_KEY: "0123456789abcdef".repeat(4),
  DATA_DIR: mkdtempSync(join(tmpdir(), "assist-e2e-")),
});
// Test-Umgebung ist vollständig explizit: eine vorhandene .env darf nichts hinzufügen
process.loadEnvFile = () => {};

await import("../server/index.ts");
