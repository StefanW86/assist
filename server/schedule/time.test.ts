import { describe, expect, it } from "vitest";
import { nextOccurrence } from "./time.ts";

const iso = (ms: number) => new Date(ms).toISOString();
const at = (utc: string) => Date.parse(utc);
const DAILY = [1, 2, 3, 4, 5, 6, 7];

describe("nächster Termin eines Weckers", () => {
  it("ohne Datum: heute, wenn noch nicht vorbei, sonst morgen (Uhr 13.12.2026 18:00 Berlin)", () => {
    const now = at("2026-12-13T17:00:00Z");
    expect(iso(nextOccurrence("06:30", [], now))).toBe("2026-12-14T05:30:00.000Z");
    expect(iso(nextOccurrence("19:00", [], now))).toBe("2026-12-13T18:00:00.000Z");
  });

  it("Mo–Fr am Freitag nach der Uhrzeit → Montag", () => {
    expect(iso(nextOccurrence("06:30", [1, 2, 3, 4, 5], at("2026-12-18T06:00:00Z")))).toBe("2026-12-21T05:30:00.000Z");
  });

  it("nicht existierende Uhrzeit im März rückt auf 03:00 Sommerzeit", () => {
    expect(iso(nextOccurrence("02:30", DAILY, at("2027-03-27T11:00:00Z")))).toBe("2027-03-28T01:00:00.000Z");
  });

  it("doppelte Uhrzeit im Oktober ergibt genau einen Termin", () => {
    const first = nextOccurrence("02:30", DAILY, at("2027-10-30T10:00:00Z"));
    expect(iso(first)).toBe("2027-10-31T00:30:00.000Z");
    expect(iso(nextOccurrence("02:30", DAILY, first))).toBe("2027-11-01T01:30:00.000Z");
    expect(iso(nextOccurrence("02:30", DAILY, at("2027-10-31T01:00:00Z")))).toBe("2027-11-01T01:30:00.000Z");
  });
});
