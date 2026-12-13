export type ExpireReason = "idle" | "limit";

/** Zeitlogik des Kostenschutzes: Leerlauf (nur ohne laufende Delegation) und Höchstdauer. */
export function createSessionGuard({ idleMs, maxMs, onExpire }: { idleMs: number; maxMs: number; onExpire(reason: ExpireReason): void }) {
  let idle: ReturnType<typeof setTimeout> | undefined;
  let working = false;
  let stopped = false;
  const stop = () => {
    stopped = true;
    clearTimeout(idle);
    clearTimeout(max);
  };
  const expire = (reason: ExpireReason) => {
    stop();
    onExpire(reason);
  };
  const arm = () => {
    clearTimeout(idle);
    if (!stopped && !working) idle = setTimeout(() => expire("idle"), idleMs);
  };
  const max = setTimeout(() => expire("limit"), maxMs);
  arm();
  return {
    activity: arm,
    setWorking(active: boolean) {
      working = active;
      arm();
    },
    stop,
  };
}
