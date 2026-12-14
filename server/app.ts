import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { authRoutes, requireAuth } from "./auth.ts";
import type { Config } from "./config.ts";
import type { McpClient } from "./mcp/client.ts";
import { ConfirmationStore } from "./ha/guard.ts";
import { type LiveClient, sessionFromSettings } from "./live.ts";
import type { DeviceServer } from "./device/server.ts";
import { type DeviceActivity, measureRoutes } from "./measure/routes.ts";
import type { MeasureStore } from "./measure/store.ts";
import { callRoutes } from "./phone.ts";
import { settingsRoutes } from "./settings/routes.ts";
import type { SettingsStore } from "./settings/store.ts";
import { createRadio, type Radio } from "./radio/radio.ts";
import { radioRoutes } from "./radio/routes.ts";
import { scheduleRoutes } from "./schedule/routes.ts";
import { openScheduleStore, type ScheduleStore } from "./schedule/store.ts";
import { soundRoutes } from "./sounds/routes.ts";
import { openSoundStore, type SoundStore } from "./sounds/store.ts";
import { createTools, type Tools } from "./tools.ts";

export type AppDeps = {
  config: Config;
  live: LiveClient;
  ha: Pick<McpClient, "callTool">;
  settings: SettingsStore;
  now?: () => number;
  onDeviceChanged?: (id: number) => void;
  tools?: Tools; // mit dem Geräte-Weg geteilt
  schedule?: ScheduleStore;
  sounds?: SoundStore;
  radio?: Radio;
  measure?: MeasureStore;
  devices?: Pick<DeviceServer, "status">;
  conversations?: DeviceActivity;
};

const BROWSER_MAX_S = 600;
const BODY_LIMIT = 64 * 1024;
// 50 Runden × (2 × 2000 Zeichen, bis 3 Byte je Zeichen, + bis zu 50 Werkzeuge) laut Schema
const CONVERSATION_BODY_LIMIT = 4 * 1024 * 1024;
// Ton bis 2 MB plus Formular-Rahmen; darüber 413 statt Feldfehler
const SOUND_BODY_LIMIT = 3 * 1024 * 1024;
const limit = (maxSize: number) => bodyLimit({ maxSize, onError: (c) => c.body(null, 413) });
const defaultLimit = limit(BODY_LIMIT);
const LIMITS: Record<string, ReturnType<typeof limit>> = { "/api/conversations": limit(CONVERSATION_BODY_LIMIT), "/api/settings/ring-sounds": limit(SOUND_BODY_LIMIT) };

export function createApp(deps: AppDeps): Hono {
  const now = deps.now ?? Date.now;
  const schedule = deps.schedule ?? openScheduleStore(":memory:", now);
  const radio = deps.radio ?? createRadio({ ha: deps.ha, settings: deps.settings });
  const devices = deps.devices ?? { status: () => [] };
  // wie schedule: Vorgabe nur für Aufrufer ohne Klingeltöne (Tests), deren Konfiguration kein dataDir braucht
  const sounds = deps.sounds ?? openSoundStore(":memory:", join(tmpdir(), "assist-sounds"));
  const tools = deps.tools ?? createTools({ ha: deps.ha, config: deps.config, settings: deps.settings, store: new ConfirmationStore(now), schedule, radio, now });
  const app = new Hono();
  app.use("/api/*", (c, next) => (LIMITS[c.req.path] ?? defaultLimit)(c, next));
  app.use("/api/*", requireAuth(deps.config, now, ["/api/login", "/api/me", "/api/logout"]));
  app.route("/api", authRoutes(deps.config, now));
  app.post("/api/session", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.sdp !== "string" || !body.sdp) return c.json({ error: "invalid_sdp" }, 400);
    const loaded = await tools.loadSession();
    try {
      const { id, sdp } = await deps.live.create(sessionFromSettings(deps.settings, loaded, { now: now() }), body.sdp);
      return c.json({ sdp, id, unreachable: loaded.unreachable, limits: { idleS: deps.settings.getLive().browserIdleS, maxS: BROWSER_MAX_S } });
    } catch (e) {
      // only the status: upstream messages may echo (masked) key material
      console.error("live session create failed", (e as { status?: number })?.status ?? "");
      return c.json({ error: "live_session_failed" }, 502);
    }
  });
  app.route("/", callRoutes(deps.config, deps.settings));
  app.route("/api", tools.routes);
  app.route("/api", settingsRoutes(deps.settings, deps.config, sounds, deps.onDeviceChanged));
  app.route("/api", soundRoutes(sounds));
  app.route("/api", scheduleRoutes({ schedule, settings: deps.settings, devices, now }));
  app.route("/api", radioRoutes({ radio, settings: deps.settings, devices }));
  if (deps.measure) {
    app.route("/api", measureRoutes({ store: deps.measure, settings: deps.settings, devices, conversations: deps.conversations ?? { deviceState: () => ({ lastWakeAt: null, sessionOpen: false }) }, now }));
  }
  return app;
}
