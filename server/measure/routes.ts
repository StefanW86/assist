import { Hono } from "hono";
import { z } from "zod";
import type { DeviceServer } from "../device/server.ts";
import type { SettingsStore } from "../settings/store.ts";
import type { MeasureStore } from "./store.ts";

const BROWSER_END_REASONS = ["user", "idle", "limit", "hidden", "error"] as const;
const text = z.string().max(2000);
const seconds = z.number().int().min(0);
const body = z.object({
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
  billedSeconds: seconds.nullable(),
  setupMs: seconds.nullable(),
  endReason: z.enum(BROWSER_END_REASONS),
  rounds: z
    .array(z.object({ user: text, assistant: text, firstAudioMs: z.null(), tools: z.array(z.object({ name: z.string().max(200), ms: seconds })).max(50), backend: z.object({ requests: seconds, input: seconds, cached: seconds, output: seconds }).optional() }))
    .max(50),
});

export type DeviceActivity = { deviceState(id: number): { lastWakeAt: string | null; sessionOpen: boolean } };

export function measureRoutes({
  store,
  settings,
  devices,
  conversations,
  now = Date.now,
}: {
  store: MeasureStore;
  settings: SettingsStore;
  devices: Pick<DeviceServer, "status">;
  conversations: DeviceActivity;
  now?: () => number;
}): Hono {
  const r = new Hono();

  r.get("/test", (c) => {
    const connected = new Map(devices.status().map((d) => [d.id, d.connectedSince]));
    return c.json({
      conversations: store.list(100),
      stats: store.stats(now()),
      devices: settings.listDevices().map((d) => ({ id: d.id, name: d.name, connectedSince: connected.get(d.id) ?? null, ...conversations.deviceState(d.id) })),
    });
  });

  r.post("/conversations", async (c) => {
    const parsed = body.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.body(null, 400);
    const { startedAt, endedAt } = parsed.data;
    store.add({ ...parsed.data, source: "browser", deviceName: null, wallSeconds: Math.max(0, (Date.parse(endedAt) - Date.parse(startedAt)) / 1000), overLimit: false });
    return c.body(null, 204);
  });

  return r;
}
