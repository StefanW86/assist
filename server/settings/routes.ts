import { Hono } from "hono";
import type { SettingsStore } from "./store.ts";
import { testConnection } from "../mcp/test-connection.ts";
import type { Config } from "../config.ts";
import { deviceHost } from "../device/server.ts";
import type { SoundStore } from "../sounds/store.ts";
import { isMediaPlayer, MEDIA_PLAYER_ERROR, parseHttpUrl, URL_ERROR, validateFavorite, validateDeviceName, validateLive, validatePrompt, validateServer } from "./validate.ts";

export function settingsRoutes(store: SettingsStore, config: Config, sounds: Pick<SoundStore, "list" | "tones">, onDeviceChanged: (id: number) => void = () => {}): Hono {
  const r = new Hono();
  const otherNames = (id?: number) => store.listServers().filter((s) => s.id !== id).map((s) => s.name);

  const otherDeviceNames = (id?: number) => store.listDevices().filter((d) => d.id !== id).map((d) => d.name);
  const host = deviceHost(config);
  const deviceEndpoint = host ? `ws://${host}/device/ws` : null;

  r.get("/settings", (c) =>
    c.json({ prompt: store.getPrompt(), servers: store.listServers(), live: store.getLive(), devices: store.listDevices(), radioFavorites: store.listFavorites(), deviceEndpoint, ringSounds: sounds.list(), ringTones: sounds.tones() }),
  );

  r.put("/settings/live", async (c) => {
    const res = validateLive(await c.req.json().catch(() => null));
    if (!res.ok) return c.json({ errors: res.errors }, 400);
    const followUpChanged = res.value.followUpS !== store.getLive().followUpS;
    store.setLive(res.value);
    // hello trägt follow_up_ms nur beim Verbinden: Geräte verbinden neu und bekommen den neuen Wert
    if (followUpChanged) for (const d of store.listDevices()) onDeviceChanged(d.id);
    return c.body(null, 204);
  });

  r.post("/settings/devices", async (c) => {
    const body = await c.req.json().catch(() => null);
    const error = validateDeviceName(body?.name, otherDeviceNames());
    if (error) return c.json({ errors: { name: error } }, 400);
    return c.json(store.createDevice(body.name.trim()), 201);
  });

  r.post("/settings/devices/:id/token", (c) => {
    const id = Number(c.req.param("id"));
    const token = store.renewDeviceToken(id);
    if (!token) return c.body(null, 404);
    onDeviceChanged(id);
    return c.json({ token });
  });

  r.put("/settings/devices/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!store.listDevices().some((d) => d.id === id)) return c.body(null, 404);
    const body = await c.req.json().catch(() => null);
    const error = validateDeviceName(body?.name, otherDeviceNames(id));
    if (error || typeof body.enabled !== "boolean") return c.json({ errors: { [error ? "name" : "enabled"]: error ?? "Ungültiger Wert." } }, 400);
    const mediaPlayer = body.mediaPlayer === "" ? null : body.mediaPlayer;
    if (mediaPlayer !== undefined && mediaPlayer !== null && !isMediaPlayer(mediaPlayer)) return c.json({ errors: { mediaPlayer: MEDIA_PLAYER_ERROR } }, 400);
    const device = store.updateDevice(id, { name: body.name.trim(), enabled: body.enabled, mediaPlayer });
    if (!body.enabled) onDeviceChanged(id);
    return c.json(device);
  });

  r.delete("/settings/devices/:id", (c) => {
    const id = Number(c.req.param("id"));
    if (!store.deleteDevice(id)) return c.body(null, 404);
    onDeviceChanged(id);
    return c.body(null, 204);
  });

  const otherFavoriteNames = (id?: number) => store.listFavorites().filter((f) => f.id !== id).map((f) => f.name);

  r.post("/settings/radio/favorites", async (c) => {
    const res = validateFavorite(await c.req.json().catch(() => null), otherFavoriteNames());
    return res.ok ? c.json(store.createFavorite(res.value), 201) : c.json({ errors: res.errors }, 400);
  });

  r.put("/settings/radio/favorites/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!store.listFavorites().some((f) => f.id === id)) return c.body(null, 404);
    const res = validateFavorite(await c.req.json().catch(() => null), otherFavoriteNames(id));
    return res.ok ? c.json(store.updateFavorite(id, res.value)) : c.json({ errors: res.errors }, 400);
  });

  r.delete("/settings/radio/favorites/:id", (c) => c.body(null, store.deleteFavorite(Number(c.req.param("id"))) ? 204 : 404));

  r.put("/settings/prompt", async (c) => {
    const body = await c.req.json().catch(() => null);
    const error = validatePrompt(body?.prompt);
    if (error) return c.json({ errors: { prompt: error } }, 400);
    store.setPrompt(body.prompt);
    return c.body(null, 204);
  });

  r.post("/settings/servers", async (c) => {
    const res = validateServer(await c.req.json().catch(() => null), otherNames());
    if (!res.ok) return c.json({ errors: res.errors }, 400);
    return c.json(store.createServer(res.value), 201);
  });

  r.post("/settings/servers/test", async (c) => {
    const body = await c.req.json().catch(() => null);
    const url = parseHttpUrl(body?.url);
    if (!url) return c.json({ errors: { url: URL_ERROR } }, 400);
    const token =
      typeof body.token === "string" && body.token ? body.token : body.token === null ? undefined : (store.getServerSecret(Number(body.id)) ?? undefined);
    return c.json(await testConnection(url.href, token));
  });

  r.put("/settings/servers/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!store.listServers().some((s) => s.id === id)) return c.body(null, 404);
    const res = validateServer(await c.req.json().catch(() => null), otherNames(id));
    if (!res.ok) return c.json({ errors: res.errors }, 400);
    return c.json(store.updateServer(id, res.value));
  });

  r.delete("/settings/servers/:id", (c) => c.body(null, store.deleteServer(Number(c.req.param("id"))) ? 204 : 404));

  return r;
}
