import { DEVICE_PARAM, type DeviceTool, functionTool, resolveDevice } from "../deviceTarget.ts";
import type { SettingsStore } from "../settings/store.ts";
import { type Entry, type Input, type Result, type ScheduleStore } from "./store.ts";
import { berlinMinute } from "./time.ts";

export const SCHEDULE_TOOL_DEFS = [
  functionTool("timer_set", "Stellt einen Timer. Liefert den Eintrag mit Restzeit.", { duration_s: { type: "integer", description: "Dauer in Sekunden" }, name: { type: "string", description: "Optional: Name des Timers" }, device: DEVICE_PARAM }, ["duration_s"]),
  functionTool(
    "alarm_set",
    "Stellt einen Wecker, einmalig (heute bzw. date) oder wiederkehrend (weekdays).",
    {
      time: { type: "string", description: "Uhrzeit HH:MM, 24 Stunden" },
      date: { type: "string", description: "Optional: Datum YYYY-MM-DD für einen einmaligen Wecker" },
      weekdays: { type: "array", items: { type: "integer" }, description: "Optional: Wochentage als Zahlen, 1 = Montag bis 7 = Sonntag" },
      name: { type: "string", description: "Optional: Name des Weckers" },
      device: DEVICE_PARAM,
    },
    ["time"],
  ),
  functionTool("schedule_list", "Listet Timer und Wecker mit Restzeit und nächstem Termin; ohne device alle Geräte. Einzige Quelle für Restzeiten und Termine.", { device: DEVICE_PARAM }),
  functionTool(
    "schedule_update",
    "Ändert einen Timer oder Wecker; nicht genannte Felder bleiben.",
    {
      id: { type: "integer", description: "id aus schedule_list" },
      duration_s: { type: "integer", description: "Neue Dauer in Sekunden (Timer, startet neu)" },
      time: { type: "string", description: "Neue Uhrzeit HH:MM (Wecker)" },
      date: { type: "string", description: "Neues Datum YYYY-MM-DD (einmaliger Wecker)" },
      weekdays: { type: "array", items: { type: "integer" }, description: "Neue Wochentage, 1 = Montag bis 7 = Sonntag; leer macht den Wecker einmalig" },
      name: { type: "string", description: "Neuer Name" },
      enabled: { type: "boolean", description: "Wiederkehrenden Wecker ein- oder ausschalten" },
    },
    ["id"],
  ),
  functionTool("schedule_delete", "Löscht einen Timer oder Wecker.", { id: { type: "integer", description: "id aus schedule_list" } }, ["id"]),
];

type Deps = { schedule: ScheduleStore; settings: Pick<SettingsStore, "listDevices">; now: () => number };

const CODES: Record<string, string> = { durationS: "invalid_duration", time: "invalid_time", weekdays: "invalid_weekdays", name: "invalid_name" };

function toModel(e: Entry, now: number) {
  return {
    id: e.id,
    kind: e.kind,
    name: e.name,
    device: e.deviceName,
    state: e.state,
    remaining_s: e.dueAt ? Math.max(0, Math.round((Date.parse(e.dueAt) - now) / 1000)) : null,
    due_at: e.dueAt ? berlinMinute(Date.parse(e.dueAt)) : null,
    time: e.time,
    weekdays: e.weekdays,
    enabled: e.enabled,
  };
}

export function scheduleTools({ schedule, settings, now }: Deps): Record<string, DeviceTool> {
  const answer = (r: Result | null) => {
    if (!r) return { error: "not_found" };
    if ("entry" in r) return { status: "done", entry: toModel(r.entry, now()) };
    const [key, message] = Object.entries(r.errors)[0];
    return { error: key === "date" ? (/Vergangenheit/.test(message) ? "in_past" : "invalid_date") : (CODES[key] ?? "invalid_input") };
  };
  const find = (id: unknown) => schedule.list().find((e) => e.id === id);
  const withDevice = (args: Record<string, unknown>, ctx: { deviceId?: number } | undefined, run: (deviceId: number) => unknown) => {
    const target = resolveDevice(settings.listDevices(), args.device, ctx?.deviceId);
    return "device" in target ? run(target.device.id) : target;
  };

  return {
    timer_set: async (args, ctx) =>
      withDevice(args, ctx, (deviceId) => answer(schedule.add({ kind: "timer", deviceId, name: args.name as string | undefined, durationS: args.duration_s as number }))),
    alarm_set: async (args, ctx) =>
      withDevice(args, ctx, (deviceId) =>
        answer(schedule.add({ kind: "alarm", deviceId, name: args.name as string | undefined, time: args.time as string, date: args.date as string | undefined, weekdays: args.weekdays as number[] | undefined })),
      ),
    schedule_list: async (args) => {
      const target = args.device === undefined ? null : resolveDevice(settings.listDevices(), args.device);
      if (target && "error" in target) return target;
      const entries = schedule.list().filter((e) => !target || e.deviceId === target.device.id);
      return { now: berlinMinute(now()), entries: entries.map((e) => toModel(e, now())) };
    },
    schedule_update: async (args) => {
      const old = find(args.id);
      if (!old) return { error: "not_found" };
      const name = (args.name as string | undefined) ?? old.name;
      const input: Input =
        old.kind === "timer"
          ? { kind: "timer", deviceId: old.deviceId, name, durationS: (args.duration_s as number | undefined) ?? old.durationS! }
          : {
              kind: "alarm",
              deviceId: old.deviceId,
              name,
              time: (args.time as string | undefined) ?? old.time!,
              weekdays: (args.weekdays as number[] | undefined) ?? old.weekdays,
              // Neue Uhrzeit ohne Datum: nächstes Vorkommen statt altem Datum.
              date: (args.date as string | undefined) ?? (args.time === undefined ? (old.date ?? undefined) : undefined),
              enabled: args.enabled as boolean | undefined,
            };
      return answer(schedule.update(old.id, input));
    },
    schedule_delete: async (args) => (typeof args.id === "number" && schedule.remove(args.id) ? { status: "done" } : { error: "not_found" }),
  };
}
