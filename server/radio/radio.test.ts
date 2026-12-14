import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openSettingsStore, type SettingsStore } from "../settings/store.ts";
import { createRadio } from "./radio.ts";

const dirs: string[] = [];
const stores: SettingsStore[] = [];
afterEach(() => {
  stores.splice(0).forEach((s) => s.close());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});

function setup(haImpl: (name: string, args: Record<string, unknown>) => unknown = () => ({ ok: true }), mediaPlayer: string | null = "media_player.kueche") {
  const dir = mkdtempSync(join(tmpdir(), "assist-radio-"));
  dirs.push(dir);
  const settings = openSettingsStore(join(dir, "assist.db"), "ab".repeat(32));
  stores.push(settings);
  const { device } = settings.createDevice("Küche");
  if (mediaPlayer) settings.updateDevice(device.id, { name: "Küche", enabled: true, mediaPlayer });
  const favorite = settings.createFavorite({ name: "WDR 2", url: "http://wdr/2" });
  const ha = { callTool: vi.fn(async (name: string, args: Record<string, unknown>) => haImpl(name, args)) };
  return { radio: createRadio({ ha, settings, fetch: vi.fn() as never }), ha, device, favorite };
}
const service = (service: string, data?: object) => ["ha_call_service", { domain: "media_player", service, entity_id: "media_player.kueche", ...(data ? { data } : {}) }];

describe("play", () => {
  it("Sendername: play_media mit Adresse des Favoriten, Zustand laut Fake", async () => {
    const { radio, ha, device } = setup((n) => (n === "ha_get_state" ? { data: { entity_id: "media_player.kueche", state: "playing", attributes: { volume_level: 0.5 } } } : {}));
    expect(await radio.play(device.id, { station: "wdr2" })).toEqual({ state: "playing", station: "WDR 2", volumePct: 50 });
    expect(ha.callTool).toHaveBeenCalledWith(...service("play_media", { media_content_id: "http://wdr/2", media_content_type: "music" }));
  });

  it("favoriteId ebenso; unbekannte favoriteId: station_not_found", async () => {
    const { radio, ha, device, favorite } = setup();
    await radio.play(device.id, { favoriteId: favorite.id });
    expect(ha.callTool).toHaveBeenCalledWith(...service("play_media", { media_content_id: "http://wdr/2", media_content_type: "music" }));
    expect(await radio.play(device.id, { favoriteId: 999 })).toEqual({ error: "station_not_found" });
  });

  it("ohne Media Player, unbekanntes Gerät, HA-Fehler", async () => {
    const none = setup(undefined, null);
    expect(await none.radio.play(none.device.id, { station: "wdr2" })).toEqual({ error: "no_media_player" });
    expect(none.ha.callTool).not.toHaveBeenCalled();
    expect(await none.radio.play(999, { station: "wdr2" })).toEqual({ error: "unknown_device" });

    const thrown = setup(() => {
      throw new Error("boom");
    });
    expect(await thrown.radio.play(thrown.device.id, { station: "wdr2" })).toEqual({ error: "ha_failed" });
    const failed = setup(() => null);
    expect(await failed.radio.stop(failed.device.id)).toEqual({ error: "ha_failed" });
  });
});

describe("play direkt nach dem Start", () => {
  it("HA meldet noch idle: trotzdem playing mit Sendername, Lautstärke aus dem Zustand", async () => {
    const { radio, device } = setup((n) => (n === "ha_get_state" ? { data: { state: "idle", attributes: { volume_level: 0.4 } } } : {}));
    expect(await radio.play(device.id, { station: "wdr2" })).toEqual({ state: "playing", station: "WDR 2", volumePct: 40 });
  });
});

describe("Lautstärke, Stopp, Status", () => {
  it("nach stop ist der Sendername vergessen", async () => {
    const { radio, device } = setup((n, a) => state("playing")(n, a));
    await radio.play(device.id, { station: "wdr2" });
    await radio.stop(device.id);
    expect(await radio.status(device.id)).toEqual({ state: "playing", station: null, volumePct: 50 });
  });

  it("setVolume und stop rufen HA; ungültige Lautstärke ohne Aufruf", async () => {
    const { radio, ha, device } = setup();
    await radio.setVolume(device.id, 35);
    expect(ha.callTool).toHaveBeenCalledWith(...service("volume_set", { volume_level: 0.35 }));
    ha.callTool.mockClear();
    expect(await radio.setVolume(device.id, 101)).toHaveProperty("error");
    expect(await radio.setVolume(device.id, -1)).toHaveProperty("error");
    expect(ha.callTool).not.toHaveBeenCalled();
    await radio.stop(device.id);
    expect(ha.callTool).toHaveBeenCalledWith(...service("media_stop"));
  });

  const state = (s: string) => (n: string, _a?: unknown) => (n === "ha_get_state" ? { entity_id: "media_player.kueche", state: s, attributes: { volume_level: 0.5 } } : {});

  it("status: playing mit Sender, paused idle ohne Sender, unavailable und Fehler", async () => {
    let current = "playing";
    const { radio, device } = setup((n, a) => state(current)(n, a));
    await radio.play(device.id, { station: "wdr2" });
    expect(await radio.status(device.id)).toEqual({ state: "playing", station: "WDR 2", volumePct: 50 });
    current = "paused";
    expect(await radio.status(device.id)).toEqual({ state: "idle", station: null, volumePct: 50 });
    current = "unavailable";
    expect(await radio.status(device.id)).toEqual({ state: "unavailable", station: null, volumePct: null });
    const broken = setup(() => {
      throw new Error("x");
    });
    expect(await broken.radio.status(broken.device.id)).toEqual({ state: "unavailable", station: null, volumePct: null });
  });
});
