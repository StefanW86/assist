import { deleteJson, getJson, postJson, putJson } from "./api";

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
export type ScheduleData = {
  now: string;
  entries: Entry[];
  devices: { id: number; name: string; connected: boolean }[];
};

export const loadSchedule = () => getJson<ScheduleData>("/api/schedule");

/** Abweichung der Serverzeit von der Browserzeit in ms. */
export const serverOffset = (serverNow: string, browserMs: number) =>
  Date.parse(serverNow) - browserMs;

export const remainingS = (
  dueAt: string,
  offsetMs: number,
  browserMs: number,
) => Math.max(0, Math.ceil((Date.parse(dueAt) - browserMs - offsetMs) / 1000));

const two = (n: number) => String(n).padStart(2, "0");

export function formatRemaining(s: number): string {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  return `${h ? `${h}:${two(m)}` : two(m)}:${two(t % 60)}`;
}

const DAYS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

export function weekdaysText(days: number[]): string {
  if (days.length === 7) return "Täglich";
  const consecutive =
    days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1] + 1);
  return consecutive
    ? `${DAYS[days[0] - 1]}–${DAYS[days[days.length - 1] - 1]}`
    : days.map((d) => DAYS[d - 1]).join(", ");
}

const berlinDate = (ms: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(ms);
const dayNumber = (date: string) =>
  Date.parse(`${date}T00:00:00Z`) / 86_400_000;
const dayText = (date: string) => {
  const [, m, d] = date.split("-");
  return `${DAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7]}, ${d}.${m}.`;
};

/** Zweite Zeile eines Weckers; `nowMs` ist die (Server-)Zeit. */
export function alarmText(
  e: Pick<Entry, "weekdays" | "date" | "enabled" | "dueAt">,
  nowMs: number,
): string {
  if (!e.weekdays.length)
    return e.date ? `Einmalig · ${dayText(e.date)}` : "Einmalig";
  const days = weekdaysText(e.weekdays);
  if (!e.enabled || !e.dueAt) return `${days} · ausgeschaltet`;
  const due = berlinDate(Date.parse(e.dueAt));
  const diff = dayNumber(due) - dayNumber(berlinDate(nowMs));
  return `${days} · nächster: ${diff === 0 ? "heute" : diff === 1 ? "morgen" : dayText(due)}`;
}

export function stateText(
  e: Pick<Entry, "state" | "lastAt">,
  nowMs: number,
): string {
  if (e.state === "missed") return "verpasst · Gerät nicht verbunden";
  if (e.state !== "rang") return "";
  const min = Math.floor((nowMs - Date.parse(e.lastAt!)) / 60_000);
  return min < 1
    ? "gerade geklingelt"
    : min < 60
      ? `vor ${min} min geklingelt`
      : `vor ${Math.floor(min / 60)} h geklingelt`;
}

export type Form = {
  kind: "timer" | "alarm";
  deviceId: string;
  name: string;
  hours: string;
  minutes: string;
  seconds: string;
  time: string;
  repeat: "once" | "weekly";
  date: string;
  weekdays: number[];
};

export const emptyForm = (kind: Form["kind"], deviceId: string): Form => ({
  kind,
  deviceId,
  name: "",
  hours: "",
  minutes: "",
  seconds: "",
  time: "",
  repeat: "once",
  date: "",
  weekdays: [],
});

export function entryToForm(e: Entry): Form {
  const s = e.durationS ?? 0;
  return {
    kind: e.kind,
    deviceId: String(e.deviceId),
    name: e.name,
    hours: e.durationS === null ? "" : String(Math.floor(s / 3600)),
    minutes: e.durationS === null ? "" : String(Math.floor((s % 3600) / 60)),
    seconds: e.durationS === null ? "" : String(s % 60),
    time: e.time ?? "",
    repeat: e.weekdays.length ? "weekly" : "once",
    date: e.date ?? "",
    weekdays: e.weekdays,
  };
}

export function formToRequest(f: Form) {
  const base = {
    kind: f.kind,
    deviceId: Number(f.deviceId),
    name: f.name.trim(),
  };
  if (f.kind === "timer")
    return {
      ...base,
      kind: "timer" as const,
      durationS:
        Number(f.hours || 0) * 3600 +
        Number(f.minutes || 0) * 60 +
        Number(f.seconds || 0),
    };
  const alarm = { ...base, kind: "alarm" as const, time: f.time };
  if (f.repeat === "weekly") return { ...alarm, weekdays: f.weekdays };
  return f.date ? { ...alarm, date: f.date } : alarm;
}

export const createEntry = (f: Form) =>
  postJson("/api/schedule", formToRequest(f));

/** PUT ohne `kind`; `enabled` nur beim Schalten eines Weckers. */
export function updateEntry(id: number, f: Form, enabled?: boolean) {
  const { kind: _kind, ...rest } = formToRequest(f);
  return putJson(
    `/api/schedule/${id}`,
    enabled === undefined ? rest : { ...rest, enabled },
  );
}

export const deleteEntry = (id: number) => deleteJson(`/api/schedule/${id}`);
