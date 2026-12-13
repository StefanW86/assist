import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionGuard } from "./sessionGuard.ts";

describe("createSessionGuard", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const make = (idleMs = 1000, maxMs = 10_000) => {
    const onExpire = vi.fn();
    return { onExpire, guard: createSessionGuard({ idleMs, maxMs, onExpire }) };
  };

  it("meldet idle nach idleMs ohne Aktivität", () => {
    const { onExpire } = make();
    vi.advanceTimersByTime(999);
    expect(onExpire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledExactlyOnceWith("idle");
  });

  it("activity startet die Frist neu", () => {
    const { onExpire, guard } = make();
    vi.advanceTimersByTime(800);
    guard.activity();
    vi.advanceTimersByTime(800);
    expect(onExpire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(onExpire).toHaveBeenCalledWith("idle");
  });

  it("während setWorking(true) feuert nichts, danach läuft die volle Frist", () => {
    const { onExpire, guard } = make();
    guard.setWorking(true);
    vi.advanceTimersByTime(5000);
    expect(onExpire).not.toHaveBeenCalled();
    guard.setWorking(false);
    vi.advanceTimersByTime(999);
    expect(onExpire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledWith("idle");
  });

  it("während setSpeaking(true) feuert nichts, nach dem Ende gilt die volle Frist", () => {
    const { onExpire, guard } = make();
    guard.setSpeaking(true);
    vi.advanceTimersByTime(5000);
    expect(onExpire).not.toHaveBeenCalled();
    guard.setSpeaking(false);
    vi.advanceTimersByTime(999);
    expect(onExpire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledExactlyOnceWith("idle");
  });

  it("Sprechen und Delegation halten die Frist unabhängig voneinander an", () => {
    const { onExpire, guard } = make();
    guard.setSpeaking(true);
    guard.setWorking(true);
    guard.setSpeaking(false);
    vi.advanceTimersByTime(5000);
    expect(onExpire).not.toHaveBeenCalled();
    guard.setWorking(false);
    vi.advanceTimersByTime(1000);
    expect(onExpire).toHaveBeenCalledWith("idle");
  });

  it("meldet limit nach maxMs trotz Aktivität", () => {
    const { onExpire, guard } = make(1000, 5000);
    for (let i = 0; i < 5; i++) {
      vi.advanceTimersByTime(900);
      guard.activity();
    }
    expect(onExpire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(500);
    expect(onExpire).toHaveBeenCalledExactlyOnceWith("limit");
  });

  it("nach stop() passiert nichts mehr", () => {
    const { onExpire, guard } = make();
    guard.stop();
    guard.activity();
    guard.setWorking(false);
    vi.advanceTimersByTime(60_000);
    expect(onExpire).not.toHaveBeenCalled();
  });
});
