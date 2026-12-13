import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { authRoutes, requireAuth } from "./auth.ts";
import type { Config } from "./config.ts";
import type { McpClient } from "./mcp/client.ts";
import { ConfirmationStore } from "./ha/guard.ts";
import { haRoutes } from "./ha/routes.ts";
import { approvalRoutes } from "./mcp/approval.ts";
import { createMcpProxy } from "./mcp/proxy.ts";
import { buildSessionConfig, type LiveClient } from "./live.ts";
import { callRoutes } from "./phone.ts";
import { settingsRoutes } from "./settings/routes.ts";
import type { SettingsStore } from "./settings/store.ts";

export type AppDeps = { config: Config; live: LiveClient; ha: Pick<McpClient, "callTool">; settings: SettingsStore; now?: () => number; onDeviceChanged?: (id: number) => void };

export function createApp(deps: AppDeps): Hono {
  const now = deps.now ?? Date.now;
  const store = new ConfirmationStore(now);
  const proxy = createMcpProxy(deps.settings, store);
  const app = new Hono();
  app.use("/api/*", bodyLimit({ maxSize: 64 * 1024, onError: (c) => c.body(null, 413) }));
  app.use("/api/*", requireAuth(deps.config, now, ["/api/login", "/api/me", "/api/logout"]));
  app.route("/api", authRoutes(deps.config, now));
  app.post("/api/session", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.sdp !== "string" || !body.sdp) return c.json({ error: "invalid_sdp" }, 400);
    const { servers, tools, unreachable } = await proxy.loadSession();
    const withTokens = servers.map((s) => ({ ...s, token: deps.settings.getServerSecret(s.id) }));
    try {
      const { id, sdp } = await deps.live.create(buildSessionConfig(deps.config, { model: deps.settings.getLive().model, promptAddition: deps.settings.getPrompt(), servers: withTokens, tools }), body.sdp);
      return c.json({ sdp, id, unreachable });
    } catch (e) {
      // only the status: upstream messages may echo (masked) key material
      console.error("live session create failed", (e as { status?: number })?.status ?? "");
      return c.json({ error: "live_session_failed" }, 502);
    }
  });
  app.route("/", callRoutes(deps.config, deps.settings));
  app.route("/api", haRoutes(deps.ha, deps.config, store));
  app.route("/api", proxy.routes);
  app.route("/api", approvalRoutes(deps.settings, store));
  app.route("/api", settingsRoutes(deps.settings, deps.config, deps.onDeviceChanged));
  return app;
}
