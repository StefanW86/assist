import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import type { Config } from "../config.ts";
import { openSettingsStore } from "../settings/store.ts";
import { openScheduleStore } from "./store.ts";

const NOW = Date.parse("2026-03-02T10:00:00Z"); // Montag
const cleanup: (() => unknown)[] = [];
afterEach(() => cleanup.splice(0).reverse().forEach((fn) => fn()));

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), "assist-sroutes-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, "assist.db");
  const settings = openSettingsStore(file, "ab".repeat(32));
  cleanup.push(() => settings.close());
  const schedule = openScheduleStore(file, () => NOW);
  cleanup.push(() => schedule.close());
  const kitchen = settings.createDevice("Küche").device;
  const bedroom = settings.createDevice("Bad").device;
  settings.updateDevice(bedroom.id, { name: "Bad", enabled: false, mediaPlayer: null });
  const config = { appPassword: "geheim", sessionSecret: "s3cret" } as unknown as Config;
  const app = createApp({
    config,
    live: undefined as never,
    ha: { callTool: async () => ({}) },
    settings,
    schedule,
    now: () => NOW,
    devices: { status: () => [{ id: kitchen.id, name: "Küche", connectedSince: "x" }] as never },
  });
  const login = await app.request("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const req = (method: string, path: string, body?: unknown, raw?: string) =>
    app.request(path, { method, headers: { "content-type": "application/json", cookie }, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  const anonymous = (method: string, path: string) => app.request(path, { method, headers: { "content-type": "application/json" }, body: method === "GET" || method === "DELETE" ? undefined : "{}" });
  return { req, anonymous, schedule, kitchen };
}

describe("Zugriffsschutz", () => {
  it("ohne Login 401 und keine Änderung; bestehende Routen bleiben geschützt", async () => {
    const { anonymous, schedule, kitchen } = await setup();
    const { entry } = schedule.add({ kind: "timer", deviceId: kitchen.id, durationS: 60 }) as { entry: { id: number } };
    for (const [m, p] of [["GET", "/api/schedule"], ["POST", "/api/schedule"], ["PUT", `/api/schedule/${entry.id}`], ["DELETE", `/api/schedule/${entry.id}`], ["GET", "/api/settings"]]) {
      expect((await anonymous(m, p)).status, `${m} ${p}`).toBe(401);
    }
    expect(schedule.list()).toHaveLength(1);
  });
});

describe("Timer und Wecker", () => {
  it("POST Timer 480 s: 201 running; GET zeigt ihn, Geräte nur aktive mit connected", async () => {
    const { req, kitchen } = await setup();
    const res = await req("POST", "/api/schedule", { kind: "timer", deviceId: kitchen.id, durationS: 480 });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ kind: "timer", state: "running", durationS: 480, dueAt: "2026-03-02T10:08:00.000Z" });
    const list = (await (await req("GET", "/api/schedule")).json()) as any;
    expect(list.now).toBe("2026-03-02T10:00:00.000Z");
    expect(list.entries).toHaveLength(1);
    expect(list.entries[0]).toMatchObject({ deviceName: "Küche", state: "running" });
    expect(list.devices).toEqual([{ id: kitchen.id, name: "Küche", connected: true }]);
  });

  it("Dauer 0: 400 mit Text; kaputtes JSON: 400 body", async () => {
    const { req, kitchen } = await setup();
    const bad = await req("POST", "/api/schedule", { kind: "timer", deviceId: kitchen.id, durationS: 0 });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ errors: { durationS: "Dauer zwischen 1 Sekunde und 24 Stunden angeben." } });
    const broken = await req("POST", "/api/schedule", undefined, "{kaputt");
    expect(broken.status).toBe(400);
    expect(await broken.json()).toEqual({ errors: { body: "Ungültige Anfrage." } });
    const brokenPut = await req("PUT", "/api/schedule/1", undefined, "{kaputt");
    expect(brokenPut.status).toBe(400);
  });

  it("PUT ändert Wecker, enabled false: off; unbekannt 404; DELETE 204, dann 404", async () => {
    const { req, kitchen } = await setup();
    const created = (await (await req("POST", "/api/schedule", { kind: "alarm", deviceId: kitchen.id, time: "07:00", weekdays: [1] })).json()) as any;
    const put = await req("PUT", `/api/schedule/${created.id}`, { deviceId: kitchen.id, time: "06:30", weekdays: [2, 3] });
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ time: "06:30", weekdays: [2, 3], state: "running" });
    const off = (await (await req("PUT", `/api/schedule/${created.id}`, { deviceId: kitchen.id, time: "06:30", weekdays: [2, 3], enabled: false })).json()) as any;
    expect(off).toMatchObject({ enabled: false, state: "off" });
    expect((await req("PUT", "/api/schedule/999", { deviceId: kitchen.id, time: "06:30" })).status).toBe(404);
    expect((await req("DELETE", `/api/schedule/${created.id}`)).status).toBe(204);
    expect((await req("DELETE", `/api/schedule/${created.id}`)).status).toBe(404);
  });
});
