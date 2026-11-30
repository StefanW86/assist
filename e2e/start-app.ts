import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const port = process.argv[2];
if (!port) throw new Error("Port als Argument erwartet");

Object.assign(process.env, {
  PORT: port,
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
