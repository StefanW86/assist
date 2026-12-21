import { afterEach, describe, expect, it } from "vitest";
import { openMeasureStore, type NewConversation } from "./store.ts";

const stores: { close(): void }[] = [];
afterEach(() => stores.splice(0).forEach((s) => s.close()));
const open = () => {
  const s = openMeasureStore(":memory:");
  stores.push(s);
  return s;
};

const base: NewConversation = {
  source: "device",
  deviceName: "Küche",
  startedAt: "2026-12-10T10:00:00.000Z",
  endedAt: "2026-12-10T10:01:00.000Z",
  billedSeconds: 60,
  wallSeconds: 60,
  setupMs: 500,
  endReason: "stop",
  overLimit: false,
  rounds: [],
};
const round = (firstAudioMs: number | null) => ({ user: "u", assistant: "a", firstAudioMs, tools: [] });
const NOW = Date.parse("2026-12-10T12:00:00.000Z");

describe("Messungen speichern", () => {
  it("501 Gespräche → 500 bleiben, das älteste fehlt", () => {
    const s = open();
    for (let i = 0; i <= 500; i++) s.add({ ...base, deviceName: `d${i}` });
    const all = s.list(1000);
    expect(all).toHaveLength(500);
    expect(all[0].deviceName).toBe("d500");
    expect(all.at(-1)!.deviceName).toBe("d1");
  });

  it("list liefert höchstens das Limit, neueste zuerst, mit Runden und usd", () => {
    const s = open();
    for (let i = 0; i < 3; i++) s.add({ ...base, deviceName: `d${i}`, rounds: [round(i)] });
    const [first, second] = s.list(2);
    expect(s.list(2)).toHaveLength(2);
    expect(first).toMatchObject({ deviceName: "d2", source: "device", rounds: [round(2)], overLimit: false, billedSeconds: 60 });
    expect(second.deviceName).toBe("d1");
  });
});

describe("Kosten", () => {
  it("120 abgerechnete Sekunden → 0,10 $; ohne billed_seconds zählt wall_seconds (60 s → 0,05 $)", () => {
    const s = open();
    s.add({ ...base, billedSeconds: 120, wallSeconds: 10 });
    s.add({ ...base, billedSeconds: null, wallSeconds: 60 });
    const [noBilled, billed] = s.list();
    expect(billed.usd).toBeCloseTo(0.1, 10);
    expect(noBilled.usd).toBeCloseTo(0.05, 10);
  });

  it("heute nach Europe/Berlin, 30 Tage; Gespräch von gestern 23:30 Berlin zählt nicht zu heute", () => {
    const s = open();
    // NOW = 10.12. 13:00 Berlin
    s.add({ ...base, startedAt: "2026-12-09T22:30:00.000Z", billedSeconds: 600 }); // 9.12. 23:30 Berlin
    s.add({ ...base, startedAt: "2026-12-09T23:30:00.000Z", billedSeconds: 60 }); // 10.12. 00:30 Berlin
    s.add({ ...base, startedAt: "2026-12-10T10:00:00.000Z", billedSeconds: null, wallSeconds: 120 });
    s.add({ ...base, startedAt: "2026-11-09T10:00:00.000Z", billedSeconds: 1000 }); // 31 Tage her
    const { today, days30 } = s.stats(NOW);
    expect(today.seconds).toBe(180);
    expect(today.usd).toBeCloseTo(0.15, 10);
    expect(days30.seconds).toBe(780);
    expect(days30.usd).toBeCloseTo(0.65, 10);
  });
});

describe("Kennzahlen", () => {
  const values = Array.from({ length: 20 }, (_, i) => (i + 1) * 100);

  it("Runden 100 … 2000 ms: Mittel 1050, p95 1900; mit 21 Runden zählt die älteste nicht", () => {
    const s = open();
    s.add({ ...base, rounds: values.map(round) });
    expect(s.stats(NOW).firstAudioMs).toEqual({ mean: 1050, p95: 1900 });
    s.add({ ...base, rounds: [round(null), round(0)] });
    // letzte 20 mit Wert: 0 und 200 … 2000
    expect(s.stats(NOW).firstAudioMs).toEqual({ mean: 1045, p95: 1900 });
  });

  it("Runden über mehrere Gespräche, null-Werte zählen nicht", () => {
    const s = open();
    s.add({ ...base, rounds: [round(1000)] });
    s.add({ ...base, rounds: [round(null), round(3000)] });
    expect(s.stats(NOW).firstAudioMs).toEqual({ mean: 2000, p95: 3000 });
  });

  it("Aufbau: die letzten 20 Gespräche mit Wert", () => {
    const s = open();
    s.add({ ...base, setupMs: 99_999 });
    s.add({ ...base, setupMs: null });
    for (const v of values) s.add({ ...base, setupMs: v });
    expect(s.stats(NOW).setupMs).toEqual({ mean: 1050, p95: 1900 });
  });

  it("ohne Werte null", () => {
    const s = open();
    s.add({ ...base, setupMs: null, rounds: [round(null)] });
    expect(s.stats(NOW)).toMatchObject({ setupMs: { mean: null, p95: null }, firstAudioMs: { mean: null, p95: null } });
  });

  it("add gibt die ID zurück; answerMs, backendMs und at kommen unverändert zurück", () => {
    const s = open();
    const rounds = [{ user: "u", assistant: "a", firstAudioMs: 800, answerMs: 3200, backendMs: [600, 400], tools: [{ name: "ha_get_state", ms: 40, at: 1500 }] }];
    const id1 = s.add({ ...base, rounds });
    const id2 = s.add(base);
    expect(id2).toBe(id1 + 1);
    expect(s.list().find((c) => c.id === id1)?.rounds).toEqual(rounds);
  });
});
