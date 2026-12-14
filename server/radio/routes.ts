import { Hono } from "hono";
import type { DeviceServer } from "../device/server.ts";
import type { SettingsStore } from "../settings/store.ts";
import type { Radio, RadioError, RadioResult } from "./radio.ts";

type Deps = { radio: Radio; settings: Pick<SettingsStore, "listDevices" | "listFavorites">; devices: Pick<DeviceServer, "status"> };

const FAILURES: Record<RadioError, { status: 400 | 404 | 409 | 502; body: object }> = {
  unknown_device: { status: 404, body: { error: "unknown_device" } },
  station_not_found: { status: 404, body: { error: "station_not_found" } },
  no_media_player: { status: 409, body: { error: "no_media_player" } },
  invalid_volume: { status: 400, body: { error: "invalid_volume" } },
  search_failed: { status: 502, body: { error: "ha_failed" } },
  ha_failed: { status: 502, body: { error: "ha_failed" } },
};

export function radioRoutes({ radio, settings, devices }: Deps): Hono {
  const r = new Hono();
  const respond = (c: { json: (b: object, s: 200 | 400 | 404 | 409 | 502) => Response }, res: RadioResult) => {
    if (!("error" in res)) return c.json(res, 200);
    const f = FAILURES[res.error];
    return c.json(f.body, f.status);
  };

  r.get("/radio", async (c) => {
    const connected = new Set(devices.status().map((d) => d.id));
    const rows = await Promise.all(
      settings.listDevices().filter((d) => d.enabled).map(async (d) => {
        const status = d.mediaPlayer ? await radio.status(d.id) : null;
        const live = status && !("error" in status) ? status : { state: d.mediaPlayer ? ("unavailable" as const) : null, station: null, volumePct: null };
        return { id: d.id, name: d.name, connected: connected.has(d.id), hasMediaPlayer: d.mediaPlayer !== null, ...live };
      }),
    );
    return c.json({ favorites: settings.listFavorites().map(({ id, name }) => ({ id, name })), devices: rows });
  });

  r.post("/radio/:deviceId/play", async (c) => {
    const body = await c.req.json().catch(() => null);
    return respond(c, await radio.play(Number(c.req.param("deviceId")), { favoriteId: Number(body?.favoriteId) }));
  });
  r.post("/radio/:deviceId/stop", async (c) => respond(c, await radio.stop(Number(c.req.param("deviceId")))));
  r.put("/radio/:deviceId/volume", async (c) => {
    const body = await c.req.json().catch(() => null);
    return respond(c, await radio.setVolume(Number(c.req.param("deviceId")), typeof body?.volumePct === "number" ? body.volumePct : NaN));
  });

  return r;
}
