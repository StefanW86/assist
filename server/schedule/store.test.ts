import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSettingsStore } from "../settings/store.ts";
import { openScheduleStore, type Input, type ScheduleStore } from "./store.ts";

const T0 = Date.parse("2026-12-13T17:00:00.000Z"); // 13.12.2026 18:00 Berlin
const MIN = 60_000;
let dir: string;
let file: string;
let clock: number;
let deviceId: number;
const closers: { close(): void }[] = [];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "assist-schedule-"));
  file = join(dir, "assist.db");
  clock = T0;
  const settings = openSettingsStore(file, "ab".repeat(32));
  closers.push(settings);
  deviceId = settings.createDevice("Küche").device.id;
});
afterEach(() => {
  closers.splice(0).forEach((c) => c.close());
  rmSync(dir, { recursive: true, force: true });
});

const open = () => {
  const s = openScheduleStore(file, () => clock);
  closers.push(s);
  return s;
};
const sql = () => {
  const db = new DatabaseSync(file);
  closers.push(db);
  return db;
};
const timer = (durationS: unknown, extra: Partial<Input> = {}) => ({ kind: "timer", deviceId, durationS, ...extra }) as Input;
const alarm = (extra: Record<string, unknown>) => ({ kind: "alarm", deviceId, time: "06:30", ...extra }) as Input;
const added = (s: ScheduleStore, input: Input) => {
  const r = s.add(input);
  if (!("entry" in r)) throw new Error(JSON.stringify(r.errors));
  return r.entry;
};

describe("Timer", () => {
  it("fällig = Anlegezeit + Dauer; Ändern der Dauer startet neu", () => {
    const s = open();
    const t = added(s, timer(480, { name: "Nudeln" }));
    expect(t).toMatchObject({ kind: "timer", deviceId, deviceName: "Küche", name: "Nudeln", durationS: 480, state: "running", dueAt: "2026-12-13T17:08:00.000Z", date: null, lastAt: null });
    clock = T0 + 100_000;
    const r = s.update(t.id, timer(60));
    expect(r && "entry" in r && r.entry).toMatchObject({ durationS: 60, dueAt: "2026-12-13T17:02:40.000Z", state: "running" });
  });

  it("update mit gleicher Dauer (nur Name) lässt dueAt unverändert", () => {
    const s = open();
    const t = added(s, timer(480, { name: "Nudeln" }));
    clock = T0 + 360_000;
    const r = s.update(t.id, timer(480, { name: "Reis" }));
    expect(r && "entry" in r && r.entry).toMatchObject({ name: "Reis", durationS: 480, dueAt: "2026-12-13T17:08:00.000Z" });
  });

  it.each([0, 86401, 1.5, "abc"])("Dauer %s → Fehler durationS, nichts gespeichert", (d) => {
    const s = open();
    expect(s.add(timer(d))).toEqual({ errors: { durationS: "Dauer zwischen 1 Sekunde und 24 Stunden angeben." } });
    expect(s.list()).toEqual([]);
  });

  it("Grenzen 1 s und 24 h sind gültig", () => {
    const s = open();
    expect(s.add(timer(1))).toHaveProperty("entry");
    expect(s.add(timer(86400))).toHaveProperty("entry");
  });
});

describe("Feldfehler", () => {
  it.each([
    [() => alarm({ time: "25:00" }), { time: "Bitte eine Uhrzeit angeben." }],
    [() => alarm({ weekdays: [0] }), { weekdays: "Ungültige Wochentage." }],
    [() => alarm({ weekdays: [8] }), { weekdays: "Ungültige Wochentage." }],
    [() => timer(60, { name: "x".repeat(41) }), { name: "Höchstens 40 Zeichen." }],
    [() => timer(60, { deviceId: 999 }), { deviceId: "Gerät nicht gefunden." }],
    [() => alarm({ date: "2026-12-12" }), { date: "Der Zeitpunkt liegt in der Vergangenheit." }],
    [() => alarm({ date: "2026-02-30" }), { date: "Ungültiges Datum." }],
  ])("%s → %o", (input, errors) => {
    const s = open();
    expect(s.add(input())).toEqual({ errors });
    expect(s.list()).toEqual([]);
  });

  it("Name mit 40 Zeichen ist gültig", () => {
    expect(open().add(timer(60, { name: "x".repeat(40) }))).toHaveProperty("entry");
  });
});

describe("Wecker", () => {
  it("einmalig ohne Datum → nächstes Vorkommen, mit Datum → dieser Tag", () => {
    const s = open();
    expect(added(s, alarm({}))).toMatchObject({ kind: "alarm", time: "06:30", weekdays: [], date: "2026-12-14", dueAt: "2026-12-14T05:30:00.000Z", state: "running", durationS: null });
    expect(added(s, alarm({ date: "2026-12-20" }))).toMatchObject({ date: "2026-12-20", dueAt: "2026-12-20T05:30:00.000Z" });
  });

  it("wiederkehrend: fire rückt vor, aus → off, ein → nächster Termin ab aktueller Uhr", () => {
    const s = open();
    const a = added(s, alarm({ weekdays: [1, 2, 3, 4, 5] }));
    expect(a).toMatchObject({ weekdays: [1, 2, 3, 4, 5], date: null, enabled: true, dueAt: "2026-12-14T05:30:00.000Z" }); // Montag
    clock = Date.parse("2026-12-14T05:31:00.000Z");
    s.fire(a.id, "missed");
    expect(s.list()[0]).toMatchObject({ state: "running", dueAt: "2026-12-15T05:30:00.000Z", lastAt: "2026-12-14T05:31:00.000Z" });

    const off = s.update(a.id, alarm({ weekdays: [1, 2, 3, 4, 5], enabled: false }));
    expect(off && "entry" in off && off.entry).toMatchObject({ state: "off", enabled: false, dueAt: null });
    expect(s.next()).toBeNull();

    clock = Date.parse("2026-12-18T06:00:00.000Z"); // Freitag 07:00 Berlin
    const on = s.update(a.id, alarm({ weekdays: [1, 2, 3, 4, 5], enabled: true }));
    expect(on && "entry" in on && on.entry).toMatchObject({ state: "running", enabled: true, dueAt: "2026-12-21T05:30:00.000Z" });
    expect(s.next()?.id).toBe(a.id);
  });
});

describe("Auslösen und Aufräumen", () => {
  it("einmaliger Timer: rang, nicht mehr in next(), nach 1 h gelöscht, update → null", () => {
    const s = open();
    const t = added(s, timer(60));
    expect(s.next()?.id).toBe(t.id);
    clock = T0 + MIN;
    s.fire(t.id, "rang");
    expect(s.list()).toMatchObject([{ id: t.id, state: "rang", dueAt: null, lastAt: "2026-12-13T17:01:00.000Z" }]);
    expect(s.next()).toBeNull();
    expect(s.update(t.id, timer(60))).toBeNull();
    clock = T0 + 60 * MIN;
    expect(s.list()).toHaveLength(1);
    clock = T0 + 62 * MIN;
    expect(s.list()).toEqual([]);
  });

  it("einmaliger Wecker missed → state missed", () => {
    const s = open();
    const a = added(s, alarm({}));
    s.fire(a.id, "missed");
    expect(s.list()[0]).toMatchObject({ state: "missed", dueAt: null });
  });

  it("update ohne enabled behält den Wert; unbekanntes kind → Feldfehler kind", () => {
    const s = open();
    const a = added(s, alarm({ weekdays: [1, 2], enabled: false }));
    const r = s.update(a.id, alarm({ weekdays: [1, 2], name: "neu" }));
    expect(r && "entry" in r && r.entry).toMatchObject({ name: "neu", enabled: false, dueAt: null });
    expect(s.add({ kind: "bogus", deviceId } as unknown as Input)).toEqual({ errors: { kind: expect.any(String) } });
  });

  it("update: unbekannt oder anderer kind → null; remove", () => {
    const s = open();
    const t = added(s, timer(60));
    expect(s.update(999, timer(60))).toBeNull();
    expect(s.update(t.id, alarm({}))).toBeNull();
    expect(s.remove(t.id)).toBe(true);
    expect(s.remove(t.id)).toBe(false);
    expect(s.list()).toEqual([]);
  });

  it("list: Timer vor Weckern, je nach Fälligkeit; next() = früheste Fälligkeit", () => {
    const s = open();
    const a1 = added(s, alarm({ time: "19:00" }));
    const t1 = added(s, timer(600));
    const a2 = added(s, alarm({ time: "18:30" }));
    const t2 = added(s, timer(60));
    expect(s.list().map((e) => e.id)).toEqual([t2.id, t1.id, a2.id, a1.id]);
    expect(s.next()?.id).toBe(t2.id);
  });
});

describe("Gerät", () => {
  it("gelöscht → Einträge fehlen in list() und Tabelle; umbenannt → deviceName folgt", () => {
    const s = open();
    added(s, timer(60));
    const db = sql();
    db.prepare("UPDATE devices SET name = 'Bad' WHERE id = ?").run(deviceId);
    expect(s.list()[0].deviceName).toBe("Bad");
    db.prepare("DELETE FROM devices WHERE id = ?").run(deviceId);
    expect(s.list()).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM schedule_entries").get()).toEqual({ n: 0 });
  });
});

describe("Persistenz und onChange", () => {
  it("schließen und neu öffnen → Einträge samt dueAt unverändert", () => {
    const s = openScheduleStore(file, () => clock); // closed here, not in afterEach
    added(s, timer(480));
    added(s, alarm({ weekdays: [6, 7] }));
    const before = s.list();
    s.close();
    expect(open().list()).toEqual(before);
  });

  it("onChange feuert bei add, update, remove, fire", () => {
    const s = open();
    let calls = 0;
    s.onChange(() => calls++);
    const t = added(s, timer(60));
    s.update(t.id, timer(120));
    s.fire(t.id, "rang");
    s.remove(t.id);
    expect(calls).toBe(4);
  });
});
