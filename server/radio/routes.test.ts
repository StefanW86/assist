import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app.ts";
import type { Config } from "../config.ts";
import { openSettingsStore } from "../settings/store.ts";

const cleanup: (() => unknown)[] = [];
afterEach(() => cleanup.splice(0).reverse().forEach((fn) => fn()));
const PLAYING = { data: { state: "playing", attributes: { volume_level: 0.5 } } };

async function setup(haImpl: (name: string, args: Record<string, unknown>) => unknown = (n) => (n === "ha_get_state" ? PLAYING : { success: true })) {
  const dir = mkdtempSync(join(tmpdir(), "assist-rroutes-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const settings = openSettingsStore(join(dir, "assist.db"), "ab".repeat(32));
  cleanup.push(() => settings.close());
  const kitchen = settings.createDevice("Küche").device;
  settings.updateDevice(kitchen.id, { name: "Küche", enabled: true, mediaPlayer: "media_player.kueche" });
  const bath = settings.createDevice("Bad").device;
  const office = settings.createDevice("Büro").device;
  settings.updateDevice(office.id, { name: "Büro", enabled: true, mediaPlayer: "media_player.buero" });
  const favorite = settings.createFavorite({ name: "WDR 2", url: "http://wdr/2" });
  const ha = { callTool: vi.fn(async (name: string, args: Record<string, unknown>) => haImpl(name, args)) };
  const config = { appPassword: "geheim", sessionSecret: "s3cret" } as unknown as Config;
  const app = createApp({ config, live: undefined as never, ha, settings, devices: { status: () => [{ id: kitchen.id, name: "Küche", connectedSince: "x" }] as never } });
  const login = await app.request("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const req = (method: string, path: string, body?: unknown, withCookie = true) =>
    app.request(path, { method, headers: { "content-type": "application/json", ...(withCookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { req, ha, kitchen, bath, office, favorite };
}
const service = (service: string, entity: string, data?: object) => ["ha_call_service", { domain: "media_player", service, entity_id: entity, ...(data ? { data } : {}) }];

describe("Radio-Routen", () => {
  it("ohne Login 401 und kein Aufruf", async () => {
    const { req, ha, kitchen, favorite } = await setup();
    const base = `/api/radio/${kitchen.id}`;
    for (const [m, p, b] of [["GET", "/api/radio"], ["POST", `${base}/play`, { favoriteId: favorite.id }], ["POST", `${base}/stop`], ["PUT", `${base}/volume`, { volumePct: 10 }]] as const) {
      expect((await req(m, p, b, false)).status, `${m} ${p}`).toBe(401);
    }
    expect(ha.callTool).not.toHaveBeenCalled();
  });

  it("GET: spielt, ohne Media Player (ohne HA-Aufruf), HA wirft", async () => {
    const { req, ha, kitchen, bath, office } = await setup((n, a) => {
      if (a.entity_id === "media_player.buero") throw new Error("down");
      return PLAYING;
    });
    const res = await req("GET", "/api/radio");
    const body = (await res.json()) as any;
    expect(body.favorites).toEqual([{ id: expect.any(Number), name: "WDR 2" }]);
    expect(body.devices).toEqual([
      { id: bath.id, name: "Bad", connected: false, hasMediaPlayer: false, state: null, station: null, volumePct: null },
      { id: office.id, name: "Büro", connected: false, hasMediaPlayer: true, state: "unavailable", station: null, volumePct: null },
      { id: kitchen.id, name: "Küche", connected: true, hasMediaPlayer: true, state: "playing", station: null, volumePct: 50 },
    ]);
    expect(ha.callTool.mock.calls.every(([, a]) => a.entity_id !== undefined && a.entity_id !== "media_player.bad")).toBe(true);
    expect(ha.callTool).toHaveBeenCalledTimes(2);
  });

  it("play: play_media, station = Favorit; 404, 409, 502", async () => {
    const { req, ha, kitchen, bath, favorite } = await setup();
    const res = await req("POST", `/api/radio/${kitchen.id}/play`, { favoriteId: favorite.id });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ state: "playing", station: "WDR 2", volumePct: 50 });
    expect(ha.callTool).toHaveBeenCalledWith(...service("play_media", "media_player.kueche", { media_content_id: "http://wdr/2", media_content_type: "music" }));
    expect((await req("POST", `/api/radio/${kitchen.id}/play`, { favoriteId: 999 })).status).toBe(404);
    expect((await req("POST", "/api/radio/999/play", { favoriteId: favorite.id })).status).toBe(404);
    const noPlayer = await req("POST", `/api/radio/${bath.id}/play`, { favoriteId: favorite.id });
    expect(noPlayer.status).toBe(409);
    expect(await noPlayer.json()).toEqual({ error: "no_media_player" });
    const failing = await setup((n) => {
      throw new Error("down");
    });
    const failed = await failing.req("POST", `/api/radio/${failing.kitchen.id}/play`, { favoriteId: failing.favorite.id });
    expect(failed.status).toBe(502);
    expect(await failed.json()).toEqual({ error: "ha_failed" });
  });

  it("volume: 35 → volume_set 0.35; 140 oder Text → 400 ohne Aufruf; stop → media_stop", async () => {
    const { req, ha, kitchen } = await setup();
    expect((await req("PUT", `/api/radio/${kitchen.id}/volume`, { volumePct: 35 })).status).toBe(200);
    expect(ha.callTool).toHaveBeenCalledWith(...service("volume_set", "media_player.kueche", { volume_level: 0.35 }));
    ha.callTool.mockClear();
    expect((await req("PUT", `/api/radio/${kitchen.id}/volume`, { volumePct: 140 })).status).toBe(400);
    expect((await req("PUT", `/api/radio/${kitchen.id}/volume`, { volumePct: "laut" })).status).toBe(400);
    expect(ha.callTool).not.toHaveBeenCalled();
    expect((await req("POST", `/api/radio/${kitchen.id}/stop`)).status).toBe(200);
    expect(ha.callTool).toHaveBeenCalledWith(...service("media_stop", "media_player.kueche"));
  });
});
