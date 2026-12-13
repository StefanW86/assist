import type { ScheduleStore } from "./store.ts";

const MAX_WAIT_MS = 60 * 60 * 1000;

type Options<T> = {
  store: ScheduleStore;
  /** Rings the device; false if it could not be reached. */
  ring: (deviceId: number, kind: "timer" | "alarm") => boolean;
  now: () => number;
  setTimer?: (fn: () => void, ms: number) => T;
  clearTimer?: (handle: T) => void;
};

/** One timer on the next due entry (at most an hour ahead); due entries ring once, never later. */
export function createScheduler<T = ReturnType<typeof setTimeout>>(opts: Options<T>) {
  const { store, now } = opts;
  const setTimer = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms) as T);
  const clearTimer = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));
  let running = false;
  let handle: T | undefined;

  const dueEntry = () => {
    const e = store.next();
    return e?.dueAt && Date.parse(e.dueAt) <= now() ? e : null;
  };

  function plan() {
    if (handle !== undefined) clearTimer(handle);
    handle = undefined;
    const next = store.next();
    if (!running || !next?.dueAt) return;
    handle = setTimer(tick, Math.min(Math.max(Date.parse(next.dueAt) - now(), 0), MAX_WAIT_MS));
  }

  function tick() {
    handle = undefined;
    for (let e = dueEntry(); e && running; e = dueEntry()) store.fire(e.id, opts.ring(e.deviceId, e.kind) ? "rang" : "missed");
    plan();
  }

  return {
    start() {
      running = true;
      for (let e = dueEntry(); e; e = dueEntry()) store.fire(e.id, "missed");
      store.onChange(plan);
      plan();
    },
    stop() {
      running = false;
      if (handle !== undefined) clearTimer(handle);
      handle = undefined;
    },
  };
}
