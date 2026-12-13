import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSettingsStore } from "../settings/store.ts";
import { createScheduler } from "./scheduler.ts";
import { openScheduleStore, type Input, type ScheduleStore } from "./store.ts";

const T0 = Date.parse("2026-12-13T17:00:00.000Z"); // 13.12.2026 18:00 Berlin
const SEC = 1000;
const MIN = 60 * SEC;
const HOUR = 60 * MIN;
let dir: string;
let file: string;
let clock: number;
let deviceId: number;
let timers: { at: number; fn: () => void }[];
let rings: [number, string][];
let ringResult: boolean;
const closers: { close(): void }[] = [];
const stoppers: { stop(): void }[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "assist-scheduler-"));
  file = join(dir, "assist.db");
  clock = T0;
  timers = [];
  rings = [];
  ringResult = true;
  const settings = openSettingsStore(file, "ab".repeat(32));
  closers.push(settings);
  deviceId = settings.createDevice("Küche").device.id;
});
afterEach(() => {
  stoppers.splice(0).forEach((s) => s.stop());
  closers.splice(0).forEach((c) => c.close());
  rmSync(dir, { recursive: true, force: true });
});

const store = () => {
  const s = openScheduleStore(file, () => clock);
  closers.push(s);
  return s;
};
const setTimer = (fn: () => void, ms: number) => {
  const t = { at: clock + ms, fn };
  timers.push(t);
  return t;
};
const clearTimer = (t: unknown) => void (timers = timers.filter((x) => x !== t));
const scheduler = (s: ScheduleStore) => {
  const sch = createScheduler({ store: s, ring: (id, kind) => (rings.push([id, kind]), ringResult), now: () => clock, setTimer, clearTimer: clearTimer as (t: unknown) => void });
  stoppers.push(sch);
  return sch;
};
/** Moves the clock forward, running the planned timers in order at their own time. */
const advance = (ms: number) => {
  const end = clock + ms;
  for (;;) {
    const next = timers.filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!next) break;
    timers = timers.filter((t) => t !== next);
    clock = Math.max(clock, next.at);
    next.fn();
  }
  clock = end;
};
const timer = (durationS: number) => ({ kind: "timer", deviceId, durationS }) as Input;
const add = (s: ScheduleStore, input: Input) => {
  const r = s.add(input);
  if (!("entry" in r)) throw new Error(JSON.stringify(r.errors));
  return r.entry;
};
const stateOf = (s: ScheduleStore, id: number) => s.list().find((e) => e.id === id)?.state;

describe("Scheduler", () => {
  it("Timer 60 s: nach 59 s kein ring, nach 60 s genau einer, Eintrag rang", () => {
    const s = store();
    scheduler(s).start();
    const e = add(s, timer(60));
    advance(59 * SEC);
    expect(rings).toEqual([]);
    advance(1 * SEC);
    expect(rings).toEqual([[deviceId, "timer"]]);
    expect(stateOf(s, e.id)).toBe("rang");
  });

  it("ring false → missed, später kein weiterer ring", () => {
    const s = store();
    scheduler(s).start();
    ringResult = false;
    const e = add(s, timer(60));
    advance(60 * SEC);
    expect(stateOf(s, e.id)).toBe("missed");
    advance(2 * HOUR);
    expect(rings).toHaveLength(1);
  });

  it("zwei gleichzeitig fällige Timer: zwei ring, beide rang", () => {
    const s = store();
    scheduler(s).start();
    const a = add(s, timer(60));
    const b = add(s, timer(60));
    advance(60 * SEC);
    expect(rings).toHaveLength(2);
    expect([stateOf(s, a.id), stateOf(s, b.id)]).toEqual(["rang", "rang"]);
  });

  it("Timer mit 3 h klingelt genau einmal", () => {
    const s = store();
    scheduler(s).start();
    add(s, timer(3 * 3600));
    advance(3 * HOUR - SEC);
    expect(rings).toEqual([]);
    advance(SEC);
    expect(rings).toHaveLength(1);
  });

  it("kurzer Timer, der zu einem laufenden langen kommt, klingelt zuerst", () => {
    const s = store();
    scheduler(s).start();
    const long = add(s, timer(600));
    const short = add(s, timer(60));
    advance(60 * SEC);
    expect(stateOf(s, short.id)).toBe("rang");
    expect(stateOf(s, long.id)).toBe("running");
    advance(540 * SEC);
    expect(stateOf(s, long.id)).toBe("rang");
    expect(rings).toHaveLength(2);
  });

  it("Neustart: Überfälliges ist missed ohne ring, Künftiges klingelt", () => {
    const first = store();
    const past = add(first, timer(60));
    const future = add(first, timer(600));
    closers.splice(closers.indexOf(first), 1);
    first.close();
    clock = T0 + 5 * MIN;
    const s = store();
    scheduler(s).start();
    expect(rings).toEqual([]);
    expect(stateOf(s, past.id)).toBe("missed");
    advance(5 * MIN);
    expect(rings).toHaveLength(1);
    expect(stateOf(s, future.id)).toBe("rang");
  });

  it("wiederkehrender Wecker klingelt, plant den nächsten Termin und klingelt erneut", () => {
    const s = store();
    scheduler(s).start();
    const e = add(s, { kind: "alarm", deviceId, time: "18:30", weekdays: [1, 2, 3, 4, 5, 6, 7] });
    advance(30 * MIN);
    expect(rings).toEqual([[deviceId, "alarm"]]);
    expect(stateOf(s, e.id)).toBe("running");
    expect(s.next()?.dueAt).toBe("2026-12-14T17:30:00.000Z");
    advance(24 * HOUR);
    expect(rings).toHaveLength(2);
  });

  it("wiederkehrender Wecker läuft auch nach verpasstem Termin weiter", () => {
    const s = store();
    scheduler(s).start();
    ringResult = false;
    add(s, { kind: "alarm", deviceId, time: "18:30", weekdays: [1, 2, 3, 4, 5, 6, 7] });
    advance(30 * MIN);
    ringResult = true;
    advance(24 * HOUR);
    expect(rings).toHaveLength(2);
  });

  it("nach stop() löst nichts mehr aus", () => {
    const s = store();
    const sch = scheduler(s);
    sch.start();
    const e = add(s, timer(60));
    sch.stop();
    advance(HOUR);
    add(s, timer(1));
    advance(HOUR);
    expect(rings).toEqual([]);
    expect(stateOf(s, e.id)).toBe("running");
  });
});
