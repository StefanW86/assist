const INTERVAL_MS = 1000;

export type Watched = { startedAt: number; terminate(): void };

/** Last resort for sessions whose regular end never happens; its timer runs only while sessions are watched. */
export function createWatchdog({ limitMs, now }: { limitMs: () => number; now: () => number }) {
  const watched = new Set<Watched>();
  let timer: NodeJS.Timeout | undefined;
  const sync = () => {
    if (watched.size && !timer) timer = setInterval(check, INTERVAL_MS);
    if (!watched.size && timer) timer = void clearInterval(timer);
  };
  const check = () => {
    for (const s of watched) {
      if (now() - s.startedAt <= limitMs()) continue;
      watched.delete(s);
      s.terminate();
    }
    sync();
  };
  return {
    add: (s: Watched) => void (watched.add(s), sync()),
    delete: (s: Watched) => void (watched.delete(s), sync()),
  };
}
