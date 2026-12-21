import { type Context, Hono } from "hono";
import type { Config } from "./config.ts";
import type { ConfirmationStore } from "./ha/guard.ts";
import type { DeviceTool, ToolContext } from "./deviceTarget.ts";
import { haTools } from "./ha/routes.ts";
import { createApproval } from "./mcp/approval.ts";
import type { McpClient } from "./mcp/client.ts";
import { createMcpProxy } from "./mcp/proxy.ts";
import type { Radio } from "./radio/radio.ts";
import { radioTools } from "./radio/tools.ts";
import type { ScheduleStore } from "./schedule/store.ts";
import { scheduleTools } from "./schedule/tools.ts";
import type { SettingsStore } from "./settings/store.ts";
import { volumeTools } from "./volume/tools.ts";
import { createVolume } from "./volume/volume.ts";

export type Tools = ReturnType<typeof createTools>;
export type ToolDeps = { ha: Pick<McpClient, "callTool">; config: Config; settings: SettingsStore; store: ConfirmationStore; schedule: ScheduleStore; radio: Radio; now?: () => number };

/** Werkzeuge und Freigaben als Funktionen; `routes` sind dünne HTTP-Hüllen darum. Je App genau eine Instanz. */
export function createTools({ ha, config, settings, store, schedule, radio, now = Date.now }: ToolDeps) {
  const ownTools: Record<string, DeviceTool> = { ...haTools(ha, config, store, now), ...scheduleTools({ schedule, settings, now }), ...radioTools({ radio, settings }), ...volumeTools({ volume: createVolume({ ha }), settings }) };
  const proxy = createMcpProxy(settings, store);
  const approve = createApproval(settings, store);

  const lookup = (name: string): DeviceTool | undefined => (Object.hasOwn(ownTools, name) ? ownTools[name] : undefined);

  async function run(name: string, tool: DeviceTool, args: Record<string, unknown>, ctx?: ToolContext): Promise<unknown> {
    try {
      return await tool(args, ctx);
    } catch (e) {
      console.error(`tool ${name} failed:`, e instanceof Error ? (e.cause ?? e.message) : e);
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }

  async function callTool(name: string, args: Record<string, unknown>, ctx?: ToolContext): Promise<unknown> {
    const tool = lookup(name) ?? proxy.lookup(name);
    return tool ? run(name, tool, args, ctx) : { error: "unknown_tool" };
  }

  const toolRoute = (find: (name: string) => DeviceTool | undefined) => async (c: Context) => {
    const name = c.req.param("name") ?? "";
    const tool = find(name);
    if (!tool) return c.json({ error: "unknown_tool" });
    const args = await c.req.json().catch(() => null);
    if (!args || typeof args !== "object" || Array.isArray(args)) return c.json({ error: "invalid_body" });
    return c.json((await run(name, tool, args)) as object);
  };

  const routes = new Hono()
    .post("/tools/:name", toolRoute(lookup))
    .post("/mcp/tools/:name", toolRoute(proxy.lookup))
    .post("/transcript", async (c) => {
      const body = await c.req.json().catch(() => null);
      if (typeof body?.text !== "string") return c.json({ error: "invalid_text" });
      store.addUtterance(body.text);
      return c.body(null, 204);
    })
    .post("/mcp/approval", async (c) => {
      const body = await c.req.json().catch(() => null);
      if (typeof body?.server_label !== "string" || typeof body?.name !== "string") return c.json({ error: "invalid_request" }, 400);
      return c.json(approve(body));
    });

  return { callTool, approve, addUtterance: (text: string) => store.addUtterance(text), loadSession: proxy.loadSession, routes };
}
