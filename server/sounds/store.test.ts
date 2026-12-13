import { unlinkSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { Config } from "../config.ts";
import { ring } from "../device/protocol.ts";
import { startDeviceServer } from "../device/server.ts";
import { createScheduler } from "../schedule/scheduler.ts";
import { openScheduleStore, type Input } from "../schedule/store.ts";
import { MP3, soundEnv } from "../testing/sounds.ts";

const T0 = Date.parse("2026-12-13T17:00:00.000Z");
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

/** Fake-Gerät am echten Geräte-Port; ein fälliger Eintrag klingelt so, wie `server/index.ts` es verdrahtet. */
async function setup(cfg: Pick<Config, "deviceBind" | "devicePort">) {
  const env = soundEnv();
  cleanup.push(env.close);
  const clock = { t: T0 };
  const timers: (() => void)[] = [];
  const schedule = openScheduleStore(env.file, () => clock.t);
  cleanup.push(() => schedule.close());
  const server = await startDeviceServer({ port: 0, settings: env.settings, sounds: env.sounds, onConnect: () => {} });
  cleanup.push(() => server.close());
  const scheduler = createScheduler({
    store: schedule,
    ring: (id, kind) => server.send(id, ring(env.sounds.ringUrl(kind, cfg))),
    now: () => clock.t,
    setTimer: (fn) => timers.push(fn),
    clearTimer: () => void timers.splice(0),
  });
  scheduler.start();
  cleanup.push(() => scheduler.stop());

  const { device, token } = env.settings.createDevice("Küche");
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/device/ws?token=${token}`);
  cleanup.push(() => ws.terminate());
  const messages: string[] = [];
  let waiting: (() => void) | undefined;
  ws.on("message", (d) => {
    messages.push(String(d));
    waiting?.();
  });
  await new Promise((r) => ws.once("open", r));
  const next = async () => {
    while (messages.length < 2) await new Promise<void>((r) => (waiting = r));
    return messages.splice(1, 1)[0];
  };
  const fire = async (input: Record<string, unknown>) => {
    const res = schedule.add({ ...input, deviceId: device.id } as Input);
    if (!("entry" in res)) throw new Error(JSON.stringify(res));
    clock.t = Date.parse(res.entry.dueAt!);
    timers.splice(0).forEach((fn) => fn());
    return next();
  };
  const timer = () => fire({ kind: "timer", durationS: 60 });
  const alarm = () => fire({ kind: "alarm", time: "18:30" });
  const gong = env.sounds.add("Gong", MP3);
  if (!("sound" in gong)) throw new Error(JSON.stringify(gong));
  return { env, timer, alarm, gong: gong.sound };
}

const CFG = { deviceBind: "192.0.2.1", devicePort: 3300 };

describe("Klingelnachricht", () => {
  it("trägt die Adresse des für die Art gewählten Tons", async () => {
    const s = await setup(CFG);
    expect(s.env.sounds.setTones({ timer: s.gong.id, alarm: null })).toBeNull();
    const [file] = readdirSync(s.env.soundDir);
    expect(await s.timer()).toBe(`{"type":"ring","url":"http://192.0.2.1:3300/device/sound/${file}"}`);
    expect(await s.alarm()).toBe('{"type":"ring"}');
  });

  it("ohne DEVICE_BIND bzw. DEVICE_PORT → ohne Adresse", async () => {
    for (const cfg of [{ devicePort: 3300 }, { deviceBind: "192.0.2.1" }]) {
      const s = await setup(cfg);
      s.env.sounds.setTones({ timer: s.gong.id, alarm: s.gong.id });
      expect(await s.timer()).toBe('{"type":"ring"}');
    }
  });

  it("Datei von der Platte gelöscht → ohne Adresse", async () => {
    const s = await setup(CFG);
    s.env.sounds.setTones({ timer: null, alarm: s.gong.id });
    unlinkSync(join(s.env.soundDir, readdirSync(s.env.soundDir)[0]));
    expect(await s.alarm()).toBe('{"type":"ring"}');
  });
});
