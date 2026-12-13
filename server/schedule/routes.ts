import { Hono } from "hono";
import type { DeviceServer } from "../device/server.ts";
import type { SettingsStore } from "../settings/store.ts";
import type { Input, Result, ScheduleStore } from "./store.ts";

type Deps = { schedule: ScheduleStore; settings: Pick<SettingsStore, "listDevices">; devices: Pick<DeviceServer, "status">; now: () => number };

export function scheduleRoutes({ schedule, settings, devices, now }: Deps): Hono {
  const r = new Hono();
  const invalid = { errors: { body: "Ungültige Anfrage." } };
  const reply = (c: { json: (b: unknown, s: 200 | 201 | 400) => Response }, res: Result, ok: 200 | 201) => ("errors" in res ? c.json(res, 400) : c.json(res.entry, ok));

  r.get("/schedule", (c) => {
    const connected = new Set(devices.status().map((d) => d.id));
    return c.json({
      now: new Date(now()).toISOString(),
      entries: schedule.list(),
      devices: settings.listDevices().filter((d) => d.enabled).map((d) => ({ id: d.id, name: d.name, connected: connected.has(d.id) })),
    });
  });

  r.post("/schedule", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return c.json(invalid, 400);
    return reply(c, schedule.add(body as Input), 201);
  });

  r.put("/schedule/:id", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") return c.json(invalid, 400);
    const id = Number(c.req.param("id"));
    const old = schedule.list().find((e) => e.id === id);
    const res = old && schedule.update(id, { ...body, kind: old.kind } as Input);
    return res ? reply(c, res, 200) : c.body(null, 404);
  });

  r.delete("/schedule/:id", (c) => c.body(null, schedule.remove(Number(c.req.param("id"))) ? 204 : 404));

  return r;
}
