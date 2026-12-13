import { afterEach, describe, expect, it, vi } from "vitest";
import { createWatchdog } from "./watchdog.ts";

afterEach(() => vi.useRealTimers());

describe("createWatchdog", () => {
  it("beendet Sitzungen erst nach Überschreiten der Grenze und hält ohne Sitzungen keinen Zeitgeber", () => {
    vi.useFakeTimers();
    let t = 0;
    const dog = createWatchdog({ limitMs: () => 5000, now: () => t });
    const terminate = vi.fn();
    const watched = { startedAt: 0, terminate };
    dog.add(watched);
    t = 5000;
    vi.advanceTimersByTime(5000);
    expect(terminate).not.toHaveBeenCalled();
    t = 5001;
    vi.advanceTimersByTime(1000);
    expect(terminate).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(5000);
    expect(terminate).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("entfernte Sitzungen werden nicht beendet", () => {
    vi.useFakeTimers();
    let t = 0;
    const dog = createWatchdog({ limitMs: () => 1000, now: () => t });
    const watched = { startedAt: 0, terminate: vi.fn() };
    dog.add(watched);
    dog.delete(watched);
    t = 10_000;
    vi.advanceTimersByTime(10_000);
    expect(watched.terminate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
