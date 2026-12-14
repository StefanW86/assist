import { afterEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../config.ts";
import { createApp } from "../app.ts";
import { toolsEnv } from "../testing/toolsEnv.ts";

const envs: ReturnType<typeof toolsEnv>[] = [];
afterEach(() => envs.splice(0).forEach((e) => e.close()));

type State = { state?: string; attributes?: { volume_level?: number; is_volume_muted?: boolean } } | null;

/** Fake-ha-mcp: Zustand des Media Players frei setzbar; Dienste gelingen, außer sie stehen in `failing`. */
function setup({ state = { state: "playing", attributes: { volume_level: 0.7, is_volume_muted: false } } as State, failing = [] as string[], devices = ["Küche"], mediaPlayer = "media_player.kueche" as string | null } = {}) {
  const ha = {
    callTool: vi.fn(async (name: string, args: Record<string, unknown>) => {
      if (name === "ha_get_state") return { data: state };
      if (name === "ha_call_service") return failing.includes(args.service as string) ? { success: false, error: "x" } : { success: true };
      return null;
    }),
  };
  const env = toolsEnv({ devices, ha });
  envs.push(env);
  if (mediaPlayer) env.settings.updateDevice(env.ids["Küche"], { name: "Küche", enabled: true, mediaPlayer });
  const ctx = { deviceId: env.ids["Küche"] };
  const call = (args: Record<string, unknown>, c: { deviceId?: number } | undefined = ctx) => env.tools.callTool("device_volume", args, c);
  const services = () => ha.callTool.mock.calls.filter(([n]) => n === "ha_call_service").map(([, a]) => a);
  return { env, ha, call, services };
}
const svc = (service: string, data: object) => ({ domain: "media_player", service, entity_id: "media_player.kueche", data });
const level = (volume_level: number, is_volume_muted = false): State => ({ state: "playing", attributes: { volume_level, is_volume_muted } });

describe("device_volume set", () => {
  it("setzt 40 bei 70 %", async () => {
    const { call, services } = setup();
    expect(await call({ action: "set", volume_pct: 40 })).toEqual({ volume_pct: 40, muted: false, device: "Küche" });
    expect(services()).toEqual([svc("volume_set", { volume_level: 0.4 })]);
  });

  it("begrenzt auf 1 bzw. 100 und meldet limited", async () => {
    const { call, services } = setup();
    expect(await call({ action: "set", volume_pct: 0 })).toEqual({ volume_pct: 1, muted: false, device: "Küche", limited: "min" });
    expect(await call({ action: "set", volume_pct: 150 })).toEqual({ volume_pct: 100, muted: false, device: "Küche", limited: "max" });
    expect(services()).toEqual([svc("volume_set", { volume_level: 0.01 }), svc("volume_set", { volume_level: 1 })]);
  });

  it("keine ganze Zahl: invalid_volume ohne HA-Aufruf", async () => {
    const { call, ha } = setup();
    expect(await call({ action: "set", volume_pct: "laut" })).toEqual({ error: "invalid_volume" });
    expect(await call({ action: "set", volume_pct: 12.5 })).toEqual({ error: "invalid_volume" });
    expect(ha.callTool).not.toHaveBeenCalled();
  });
});

describe("device_volume change", () => {
  it("+1 bei 55 % ergibt 65", async () => {
    const { call, services } = setup({ state: level(0.55) });
    expect(await call({ action: "change", steps: 1 })).toEqual({ volume_pct: 65, muted: false, device: "Küche" });
    expect(services()).toEqual([svc("volume_set", { volume_level: 0.65 })]);
  });

  it("−3 bei 20 % ergibt 1 mit limited min, +2 bei 95 % ergibt 100 mit limited max", async () => {
    const low = setup({ state: level(0.2) });
    expect(await low.call({ action: "change", steps: -3 })).toEqual({ volume_pct: 1, muted: false, device: "Küche", limited: "min" });
    const high = setup({ state: level(0.95) });
    expect(await high.call({ action: "change", steps: 2 })).toEqual({ volume_pct: 100, muted: false, device: "Küche", limited: "max" });
    expect(high.services()).toEqual([svc("volume_set", { volume_level: 1 })]);
  });

  it("−1 bei 0 %: keine Änderung, limited min, kein volume_set", async () => {
    const { call, services } = setup({ state: level(0) });
    expect(await call({ action: "change", steps: -1 })).toEqual({ volume_pct: 0, muted: false, device: "Küche", limited: "min" });
    expect(services()).toEqual([]);
  });

  it("steps 0 bzw. keine ganze Zahl: invalid_volume ohne HA-Aufruf", async () => {
    const { call, ha } = setup();
    expect(await call({ action: "change", steps: 0 })).toEqual({ error: "invalid_volume" });
    expect(await call({ action: "change", steps: 1.5 })).toEqual({ error: "invalid_volume" });
    expect(ha.callTool).not.toHaveBeenCalled();
  });

  it("ohne volume_level: volume_unknown", async () => {
    const { call, services } = setup({ state: { state: "idle", attributes: {} } });
    expect(await call({ action: "change", steps: 1 })).toEqual({ error: "volume_unknown" });
    expect(services()).toEqual([]);
  });
});

describe("device_volume get", () => {
  it("liefert gerundete Lautstärke und Stummschaltung ohne Dienstaufruf", async () => {
    const { call, services } = setup({ state: level(0.33, true) });
    expect(await call({ action: "get" })).toEqual({ volume_pct: 33, muted: true, device: "Küche" });
    expect(services()).toEqual([]);
  });
});

describe("device_volume Stummschaltung", () => {
  it("stumm: nach volume_set volume_mute false, Ergebnis muted false", async () => {
    const { call, services } = setup({ state: level(0.5, true) });
    expect(await call({ action: "set", volume_pct: 30 })).toEqual({ volume_pct: 30, muted: false, device: "Küche" });
    expect(services()).toEqual([svc("volume_set", { volume_level: 0.3 }), svc("volume_mute", { is_volume_muted: false })]);
  });

  it("volume_mute scheitert: ha_failed", async () => {
    const { call } = setup({ state: level(0.5, true), failing: ["volume_mute"] });
    expect(await call({ action: "change", steps: 1 })).toEqual({ error: "ha_failed" });
  });
});

describe("device_volume Fehler", () => {
  it("Gerät ohne Media Player: no_media_player ohne HA-Aufruf", async () => {
    const { call, ha } = setup({ mediaPlayer: null });
    expect(await call({ action: "get" })).toEqual({ error: "no_media_player" });
    expect(ha.callTool).not.toHaveBeenCalled();
  });

  it("Zustand unavailable bzw. HA nicht lesbar: unavailable ohne Dienstaufruf", async () => {
    const off = setup({ state: { state: "unavailable", attributes: {} } });
    expect(await off.call({ action: "set", volume_pct: 50 })).toEqual({ error: "unavailable" });
    expect(off.services()).toEqual([]);
    const broken = setup({ state: null });
    expect(await broken.call({ action: "get" })).toEqual({ error: "unavailable" });
  });

  it("volume_set scheitert: ha_failed ohne weiteren Aufruf", async () => {
    const { call, services } = setup({ state: level(0.5, true), failing: ["volume_set"] });
    expect(await call({ action: "set", volume_pct: 30 })).toEqual({ error: "ha_failed" });
    expect(services()).toEqual([svc("volume_set", { volume_level: 0.3 })]);
  });

  it("unbekannter Raum: unknown_device mit devices; zwei Geräte ohne Raum und Kontext: device_required", async () => {
    const { call } = setup({ devices: ["Küche", "Flur"] });
    expect(await call({ action: "get", device: "Keller" })).toEqual({ error: "unknown_device", devices: ["Flur", "Küche"] });
    expect(await call({ action: "get" }, undefined)).toEqual({ error: "device_required", devices: ["Flur", "Küche"] });
  });

  it("genannter Raum gilt vor dem sprechenden Gerät", async () => {
    const { call, env } = setup({ devices: ["Küche", "Flur"] });
    expect(await call({ action: "get", device: "küche" }, { deviceId: env.ids["Flur"] })).toEqual({ volume_pct: 70, muted: false, device: "Küche" });
  });
});

describe("Routen", () => {
  it("/api/tools/device_volume ist erreichbar, /api/tools/radio_volume nicht", async () => {
    const { env } = setup();
    const config = { ...env.config, appPassword: "geheim", sessionSecret: "s".repeat(32) } as unknown as Config;
    const app = createApp({ config, live: undefined as never, ha: { callTool: async () => null }, settings: env.settings, tools: env.tools });
    const post = (headers: Record<string, string>, path: string, body: object) => app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    const cookie = (await post({}, "/api/login", { password: "geheim" })).headers.get("set-cookie")!.split(";")[0];
    expect(await (await post({ cookie }, "/api/tools/device_volume", { action: "get" })).json()).toEqual({ volume_pct: 70, muted: false, device: "Küche" });
    expect(await (await post({ cookie }, "/api/tools/radio_volume", { volume_pct: 30 })).json()).toEqual({ error: "unknown_tool" });
  });
});
