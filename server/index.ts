import { existsSync } from "node:fs";
import { join } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.ts";
import { ring } from "./device/protocol.ts";
import { createRadio } from "./radio/radio.ts";
import { createScheduler } from "./schedule/scheduler.ts";
import { openScheduleStore } from "./schedule/store.ts";
import { createConversations } from "./device/conversation.ts";
import { startDeviceServer } from "./device/server.ts";
import { loadConfig } from "./config.ts";
import { createMcpClient } from "./mcp/client.ts";
import { ConfirmationStore } from "./ha/guard.ts";
import { createLiveClient } from "./live.ts";
import { createWarmSocket } from "./live-warm.ts";
import { logConversation } from "./measure/log.ts";
import { openMeasureStore } from "./measure/store.ts";
import { openSettingsStore } from "./settings/store.ts";
import { openSoundStore } from "./sounds/store.ts";
import { createTools } from "./tools.ts";

if (existsSync(".env")) process.loadEnvFile();

const config = loadConfig(process.env);
const settings = openSettingsStore(join(config.dataDir, "assist.db"), config.settingsKey, config.liveBackendModel);
const sounds = openSoundStore(join(config.dataDir, "assist.db"), join(config.dataDir, "sounds"));
const measure = openMeasureStore(join(config.dataDir, "assist.db"));
// Listens on all interfaces (needed in the container); the LAN binding is done by Compose.
const ha = createMcpClient(config.haMcpUrl, config.haToken);
// Browser und Geräte teilen Werkzeuge und Bestätigungsspeicher (eine Instanz je App)
const schedule = openScheduleStore(join(config.dataDir, "assist.db"), Date.now);
const radio = createRadio({ ha, settings });
const tools = createTools({ ha, config, settings, store: new ConfirmationStore(Date.now), schedule, radio });
const warmSocket = config.liveWarm ? createWarmSocket({ url: config.liveWsUrl, apiKey: config.openaiApiKey }) : undefined;
const conversations = createConversations({
  settings,
  config,
  tools,
  warmSocket,
  onEnd: (r) => logConversation(join(config.dataDir, "conversations.log"), measure.add({ source: "device", ...r }), r),
});
const devices = config.devicePort ? await startDeviceServer({ port: config.devicePort, settings, sounds, onConnect: conversations.attach }) : null;
if (devices) console.log(`Geräte-Port ${devices.port}`);
const scheduler = createScheduler({ store: schedule, ring: (id, kind) => devices?.send(id, ring(sounds.ringUrl(kind, config))) ?? false, now: Date.now });
scheduler.start();
const app = createApp({
  config,
  live: createLiveClient(config.openaiApiKey),
  ha,
  settings,
  tools,
  schedule,
  sounds,
  radio,
  measure,
  devices: devices ?? undefined,
  conversations,
  onDeviceChanged: (id) => devices?.disconnect(id),
});

// Static frontend from dist/ (relative to cwd); SPA fallback for every non-API GET.
app.use("*", serveStatic({ root: "./dist" }));
app.get("*", (c, next) => (c.req.path === "/api" || c.req.path.startsWith("/api/") ? next() : serveStatic({ path: "./dist/index.html" })(c, next)));

serve({ fetch: app.fetch, port: config.port }, (info) => console.log(`assist läuft auf Port ${info.port}`));

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    scheduler.stop();
    warmSocket?.stop();
    await conversations.closeAll("shutdown");
    process.exit(0);
  });
}
