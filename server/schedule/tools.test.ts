import { afterEach, describe, expect, it } from "vitest";
import { toolsEnv } from "../testing/toolsEnv.ts";

const envs: ReturnType<typeof toolsEnv>[] = [];
afterEach(() => envs.splice(0).forEach((e) => e.close()));
const setup = (devices = ["Küche", "Schlafzimmer"]) => {
  const env = toolsEnv({ devices });
  envs.push(env);
  return env;
};
const entryOf = (r: unknown) => (r as { entry: Record<string, unknown> }).entry;

describe("Zielgerät", () => {
  it("Name, sonst sprechendes Gerät, sonst einziges Gerät, sonst Fehler", async () => {
    const { tools, ids, schedule } = setup();
    const kitchen = entryOf(await tools.callTool("timer_set", { duration_s: 60 }, { deviceId: ids["Küche"] }));
    expect(kitchen.device).toBe("Küche");
    const bedroom = entryOf(await tools.callTool("timer_set", { duration_s: 60, device: "schlafzimmer" }, { deviceId: ids["Küche"] }));
    expect(bedroom.device).toBe("Schlafzimmer");
    expect(await tools.callTool("timer_set", { duration_s: 60 })).toEqual({ error: "device_required", devices: ["Küche", "Schlafzimmer"] });
    expect(await tools.callTool("timer_set", { duration_s: 60, device: "Bad" })).toEqual({ error: "unknown_device", devices: ["Küche", "Schlafzimmer"] });
    expect(schedule.list()).toHaveLength(2);
  });

  it("einziges Gerät ohne Kontext", async () => {
    const { tools } = setup(["Küche"]);
    expect(entryOf(await tools.callTool("timer_set", { duration_s: 60 })).device).toBe("Küche");
  });
});

describe("Eingaben", () => {
  it("ungültige Dauer, Uhrzeit und vergangenes Datum speichern nichts", async () => {
    const { tools, schedule } = setup(["Küche"]);
    expect(await tools.callTool("timer_set", { duration_s: 0 })).toEqual({ error: "invalid_duration" });
    expect(await tools.callTool("alarm_set", { time: "7 Uhr" })).toEqual({ error: "invalid_time" });
    expect(await tools.callTool("alarm_set", { time: "07:00", date: "2026-12-12" })).toEqual({ error: "in_past" });
    expect(schedule.list()).toEqual([]);
  });

  it("Wecker an Werktagen: nächster Termin am Montag", async () => {
    const { tools } = setup(["Küche"]);
    const entry = entryOf(await tools.callTool("alarm_set", { time: "06:30", weekdays: [1, 2, 3, 4, 5] }));
    expect(entry).toMatchObject({ kind: "alarm", due_at: "2026-12-14 06:30", time: "06:30", weekdays: [1, 2, 3, 4, 5], enabled: true, state: "running" });
  });
});

describe("schedule_list", () => {
  it("alle Geräte mit Restzeit, gefiltert nach Gerät", async () => {
    const { tools, ids, clock } = setup();
    await tools.callTool("timer_set", { duration_s: 480 }, { deviceId: ids["Küche"] });
    await tools.callTool("timer_set", { duration_s: 600, name: "Nudeln" }, { deviceId: ids["Schlafzimmer"] });
    clock.t += 100_000;
    const all = (await tools.callTool("schedule_list", {})) as { now: string; entries: { device: string; remaining_s: number }[] };
    expect(all.now).toBe("2026-12-13 18:21");
    expect(all.entries.map((e) => [e.device, e.remaining_s])).toEqual([["Küche", 380], ["Schlafzimmer", 500]]);
    const kitchen = (await tools.callTool("schedule_list", { device: "küche" })) as { entries: { device: string }[] };
    expect(kitchen.entries.map((e) => e.device)).toEqual(["Küche"]);
  });
});

describe("schedule_update und schedule_delete", () => {
  it("ausschalten, ohne andere Felder zu verlieren; später Ändern schaltet nicht wieder ein", async () => {
    const { tools, ids } = setup();
    const { id } = entryOf(await tools.callTool("alarm_set", { time: "06:30", weekdays: [1, 2], name: "Arbeit" }, { deviceId: ids["Küche"] })) as { id: number };
    expect(entryOf(await tools.callTool("schedule_update", { id, enabled: false }))).toMatchObject({ state: "off", enabled: false, time: "06:30", weekdays: [1, 2], name: "Arbeit", device: "Küche" });
    expect(entryOf(await tools.callTool("schedule_update", { id, time: "07:00" }))).toMatchObject({ state: "off", enabled: false, time: "07:00" });
  });

  it("einmaliger Wecker: nur neue Uhrzeit gilt für das nächste Vorkommen, sonst bleibt der Termin", async () => {
    const { tools, ids } = setup(["Küche"]);
    const { id } = entryOf(await tools.callTool("alarm_set", { time: "19:00", date: "2026-12-14" }, { deviceId: ids["Küche"] })) as { id: number };
    expect(entryOf(await tools.callTool("schedule_update", { id, name: "x" }))).toMatchObject({ date: "2026-12-14", time: "19:00" });
    expect(entryOf(await tools.callTool("schedule_update", { id, time: "18:00" }))).toMatchObject({ date: "2026-12-14", time: "18:00" });
    expect(entryOf(await tools.callTool("schedule_update", { id, time: "18:30" }))).toMatchObject({ date: "2026-12-13", time: "18:30" });
  });

  it("Timer neu setzen und unbekannte id", async () => {
    const { tools } = setup(["Küche"]);
    const { id } = entryOf(await tools.callTool("timer_set", { duration_s: 60 })) as { id: number };
    expect(entryOf(await tools.callTool("schedule_update", { id, duration_s: 300 }))).toMatchObject({ remaining_s: 300 });
    expect(await tools.callTool("schedule_update", { id: 999, name: "x" })).toEqual({ error: "not_found" });
  });

  it("Timer umbenennen startet ihn nicht neu", async () => {
    const { tools, clock } = setup(["Küche"]);
    const { id } = entryOf(await tools.callTool("timer_set", { duration_s: 600 })) as { id: number };
    clock.t += 480_000;
    expect(entryOf(await tools.callTool("schedule_update", { id, name: "Reis" }))).toMatchObject({ name: "Reis", remaining_s: 120 });
  });

  it("löschen, zweiter Aufruf not_found", async () => {
    const { tools } = setup(["Küche"]);
    const { id } = entryOf(await tools.callTool("timer_set", { duration_s: 60 })) as { id: number };
    expect(await tools.callTool("schedule_delete", { id })).toEqual({ status: "done" });
    expect(await tools.callTool("schedule_delete", { id })).toEqual({ error: "not_found" });
  });
});
