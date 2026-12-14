import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { berlinDate, nextOccurrence, occurrenceOn } from "./time.ts";

export type Input =
  | { kind: "timer"; deviceId: number; name?: string; durationS: number }
  | { kind: "alarm"; deviceId: number; name?: string; time: string; weekdays?: number[]; date?: string; enabled?: boolean };
export type Entry = {
  id: number;
  kind: "timer" | "alarm";
  deviceId: number;
  deviceName: string;
  name: string;
  durationS: number | null;
  time: string | null;
  weekdays: number[];
  date: string | null;
  enabled: boolean;
  dueAt: string | null;
  state: "running" | "off" | "rang" | "missed";
  lastAt: string | null;
};
export type Result = { entry: Entry } | { errors: Record<string, string> };
export type ScheduleStore = ReturnType<typeof openScheduleStore>;

const MAX_DURATION_S = 24 * 60 * 60;
const KEEP_DONE_MS = 60 * 60 * 1000;
const MAX_NAME = 40;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS schedule_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT, device_id INTEGER NOT NULL, kind TEXT CHECK (kind IN ('timer','alarm')),
  name TEXT NOT NULL DEFAULT '', duration_s INTEGER, time TEXT, weekdays TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1, due_at TEXT, last_result TEXT CHECK (last_result IN ('rang','missed')),
  last_at TEXT, created_at TEXT NOT NULL);`;
const VIEW = `SELECT e.id, e.kind, e.device_id AS deviceId, d.name AS deviceName, e.name, e.duration_s AS durationS, e.time,
  e.weekdays, e.enabled, e.due_at AS dueAt, e.last_result AS lastResult, e.last_at AS lastAt
  FROM schedule_entries e JOIN devices d ON d.id = e.device_id`;

type Row = Omit<Entry, "weekdays" | "enabled" | "date" | "state"> & { weekdays: string; enabled: number; lastResult: "rang" | "missed" | null };
type Fields = { deviceId: number; name: string; durationS: number | null; time: string | null; weekdays: string; enabled: number; dueAt: string | null };

const iso = (ms: number) => new Date(ms).toISOString();
const parseWeekdays = (s: string) => (s ? s.split(",").map(Number) : []);

function toEntry({ weekdays: w, enabled, lastResult, ...row }: Row): Entry {
  const weekdays = parseWeekdays(w);
  const oneTimeAlarm = row.kind === "alarm" && !weekdays.length;
  return {
    ...row,
    weekdays,
    enabled: enabled === 1,
    date: oneTimeAlarm && row.dueAt ? berlinDate(Date.parse(row.dueAt)) : null,
    state: row.dueAt ? "running" : weekdays.length ? "off" : lastResult!,
  };
}

/** Validates an input and computes its next due time; recurring alarms default to enabled. */
function plan(input: Input, now: number, deviceExists: (id: number) => boolean): { fields: Fields } | { errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  if (input.kind !== "timer" && input.kind !== "alarm") return { errors: { kind: "Ungültige Art." } };
  const name = input.name ?? "";
  if (typeof name !== "string" || name.length > MAX_NAME) errors.name = `Höchstens ${MAX_NAME} Zeichen.`;
  if (!Number.isInteger(input.deviceId) || !deviceExists(input.deviceId)) errors.deviceId = "Gerät nicht gefunden.";
  const base = { deviceId: input.deviceId, name };

  if (input.kind === "timer") {
    const d = input.durationS;
    if (!Number.isInteger(d) || d < 1 || d > MAX_DURATION_S) errors.durationS = "Dauer zwischen 1 Sekunde und 24 Stunden angeben.";
    if (Object.keys(errors).length) return { errors };
    return { fields: { ...base, durationS: d, time: null, weekdays: "", enabled: 1, dueAt: iso(now + d * 1000) } };
  }

  const { time, date } = input;
  const weekdays = input.weekdays ?? [];
  const validTime = typeof time === "string" && TIME.test(time);
  if (!validTime) errors.time = "Bitte eine Uhrzeit angeben.";
  if (!Array.isArray(weekdays) || !weekdays.every((w) => Number.isInteger(w) && w >= 1 && w <= 7)) errors.weekdays = "Ungültige Wochentage.";
  let dueAt: number | null = null;
  if (validTime && date !== undefined && !weekdays.length) {
    try {
      if (!DATE.test(date)) throw new RangeError(date);
      dueAt = occurrenceOn(date, time);
      if (dueAt <= now) errors.date = "Der Zeitpunkt liegt in der Vergangenheit.";
    } catch {
      errors.date = "Ungültiges Datum.";
    }
  }
  if (Object.keys(errors).length) return { errors };

  const sorted = [...new Set(weekdays)].sort((a, b) => a - b);
  const enabled = sorted.length ? (input.enabled ?? true) : true;
  if (dueAt === null && enabled) dueAt = nextOccurrence(time, sorted, now);
  return { fields: { ...base, durationS: null, time, weekdays: sorted.join(","), enabled: enabled ? 1 : 0, dueAt: dueAt === null ? null : iso(dueAt) } };
}

/** Opens (and creates) the timer/alarm table in the given DB file, which also holds the `devices` table. */
export function openScheduleStore(file: string, now: () => number) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  const listeners: (() => void)[] = [];
  const changed = () => listeners.forEach((cb) => cb());

  const deviceExists = (id: number) => db.prepare("SELECT 1 FROM devices WHERE id = ?").get(id) !== undefined;
  const row = (id: number) => db.prepare(`${VIEW} WHERE e.id = ?`).get(id) as Row | undefined;
  // Foreign keys only act per connection, and the settings store deletes devices on its own.
  const cleanUp = () =>
    db
      .prepare("DELETE FROM schedule_entries WHERE device_id NOT IN (SELECT id FROM devices) OR (weekdays = '' AND due_at IS NULL AND last_at < ?)")
      .run(iso(now() - KEEP_DONE_MS));

  return {
    add(input: Input): Result {
      const p = plan(input, now(), deviceExists);
      if ("errors" in p) return p;
      const f = p.fields;
      const { lastInsertRowid } = db
        .prepare("INSERT INTO schedule_entries (device_id, kind, name, duration_s, time, weekdays, enabled, due_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(f.deviceId, input.kind, f.name, f.durationS, f.time, f.weekdays, f.enabled, f.dueAt, iso(now()));
      changed();
      return { entry: toEntry(row(Number(lastInsertRowid))!) };
    },
    /** null for unknown ids, a changed kind and finished one-time entries. */
    update(id: number, input: Input): Result | null {
      const old = row(id);
      if (!old || old.kind !== input.kind || (!old.weekdays && !old.dueAt)) return null;
      // Fehlt `enabled`, bleibt der bisherige Wert des Weckers.
      const p = plan(input.kind === "alarm" ? { ...input, enabled: input.enabled ?? old.enabled === 1 } : input, now(), deviceExists);
      if ("errors" in p) return p;
      // Nur eine geänderte Dauer startet einen laufenden Timer neu.
      const f = input.kind === "timer" && old.durationS === input.durationS ? { ...p.fields, dueAt: old.dueAt } : p.fields;
      db.prepare("UPDATE schedule_entries SET device_id = ?, name = ?, duration_s = ?, time = ?, weekdays = ?, enabled = ?, due_at = ? WHERE id = ?").run(
        f.deviceId,
        f.name,
        f.durationS,
        f.time,
        f.weekdays,
        f.enabled,
        f.dueAt,
        id,
      );
      changed();
      return { entry: toEntry(row(id)!) };
    },
    remove(id: number) {
      const removed = db.prepare("DELETE FROM schedule_entries WHERE id = ?").run(id).changes > 0;
      if (removed) changed();
      return removed;
    },
    list() {
      cleanUp();
      return (db.prepare(`${VIEW} ORDER BY e.kind = 'alarm', e.due_at IS NULL, e.due_at, e.id`).all() as Row[]).map(toEntry);
    },
    next() {
      cleanUp();
      const r = db.prepare(`${VIEW} WHERE e.due_at IS NOT NULL ORDER BY e.due_at, e.id LIMIT 1`).get() as Row | undefined;
      return r ? toEntry(r) : null;
    },
    /** Marks a ring; recurring alarms move on to their next date, one-time entries are kept for an hour. */
    fire(id: number, result: "rang" | "missed") {
      cleanUp();
      const r = row(id);
      if (!r) return;
      const weekdays = parseWeekdays(r.weekdays);
      const dueAt = weekdays.length && r.enabled ? iso(nextOccurrence(r.time!, weekdays, now())) : null;
      db.prepare("UPDATE schedule_entries SET due_at = ?, last_result = ?, last_at = ? WHERE id = ?").run(dueAt, result, iso(now()), id);
      changed();
    },
    onChange: (cb: () => void) => void listeners.push(cb),
    close: () => db.close(),
  };
}
