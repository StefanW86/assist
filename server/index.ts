import { existsSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.ts";
import { createConversations } from "./device/conversation.ts";
import { startDeviceServer } from "./device/server.ts";
import { loadConfig } from "./config.ts";
import { createMcpClient } from "./mcp/client.ts";
import { createLiveClient } from "./live.ts";
import { openSettingsStore } from "./settings/store.ts";

if (existsSync(".env")) process.loadEnvFile();

const config = loadConfig(process.env);
const settings = openSettingsStore(join(config.dataDir, "assist.db"), config.settingsKey);
// Listens on all interfaces (needed in the container); the LAN binding is done by Compose.
// T07 stores the records; until then only the end reason is logged.
const conversations = createConversations({ settings, config, onEnd: (r) => console.log(`Gespräch beendet: ${r.endReason}`) });
const devices = config.devicePort ? await startDeviceServer({ port: config.devicePort, settings, onConnect: conversations.attach }) : null;
if (devices) console.log(`Geräte-Port ${devices.port}`);
const app = createApp({
  config,
  live: createLiveClient(config.openaiApiKey),
  ha: createMcpClient(config.haMcpUrl, config.haToken),
  settings,
  onDeviceChanged: (id) => devices?.disconnect(id),
});

// Static frontend from dist/ (relative to cwd); SPA fallback for every non-API GET.
app.use("*", serveStatic({ root: "./dist" }));
app.get("*", (c, next) => (c.req.path === "/api" || c.req.path.startsWith("/api/") ? next() : serveStatic({ path: "./dist/index.html" })(c, next)));

serve({ fetch: app.fetch, port: config.port }, (info) => console.log(`assist läuft auf Port ${info.port}`));

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    await conversations.closeAll("shutdown");
    process.exit(0);
  });
}
