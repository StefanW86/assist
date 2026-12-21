import { afterEach, describe, expect, it, vi } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConversationRecord } from "../device/conversation.ts";
import { logConversation } from "./log.ts";

const dirs: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const d of dirs.splice(0)) {
    chmodSync(d, 0o700);
    rmSync(d, { recursive: true, force: true });
  }
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "assist-log-"));
  dirs.push(d);
  return d;
};

const record: ConversationRecord = {
  deviceName: "Küche",
  startedAt: "2026-12-21T10:00:00.000Z",
  endedAt: "2026-12-21T10:01:00.000Z",
  billedSeconds: 60,
  wallSeconds: 59.5,
  setupMs: 700,
  openMs: 300,
  firstInputMs: 700,
  firstOutputMs: 1500,
  outRmsDb: -15.3,
  outPeakDb: -12.2,
  endReason: "stop",
  overLimit: false,
  warm: true,
  rounds: [
    {
      user: "Geheimer Satz",
      assistant: "Geheime Antwort",
      firstAudioMs: 800,
      answerMs: 3200,
      backendMs: [600, 400],
      tools: [{ name: "ha_get_state", ms: 40, at: 1500 }],
      backend: { requests: 2, input: 100, cached: 40, output: 20 },
    },
    { user: "", assistant: "", firstAudioMs: null, tools: [] },
  ],
};

describe("logConversation", () => {
  it("zwei Gespräche → zwei Zeilen JSON mit den Feldern, ohne Gesprächstexte", () => {
    const file = join(tmp(), "conversations.log");
    logConversation(file, 7, record);
    logConversation(file, 8, record);
    const text = readFileSync(file, "utf8");
    const lines = text.trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0])).toEqual({
      id: 7,
      at: "2026-12-21T10:00:00.000Z",
      device: "Küche",
      end: "stop",
      billedS: 60,
      wallS: 59.5,
      warm: true,
      openMs: 300,
      startMs: 700,
      firstInputMs: 700,
      firstOutputMs: 1500,
      outRmsDb: -15.3,
      outPeakDb: -12.2,
      rounds: [
        { firstAudioMs: 800, answerMs: 3200, backendMs: [600, 400], tools: [{ name: "ha_get_state", at: 1500, ms: 40 }], tokens: { requests: 2, input: 100, cached: 40, output: 20 } },
        { firstAudioMs: null, answerMs: null, backendMs: [], tools: [] },
      ],
    });
    expect(JSON.parse(lines[1]).id).toBe(8);
    expect(text).not.toMatch(/Geheim|"user"|"assistant"/);
  });

  it("ab 5 MB wird rotiert: .1 mit altem Inhalt (ersetzt eine vorhandene), neue Datei mit einer Zeile", () => {
    const file = join(tmp(), "conversations.log");
    writeFileSync(`${file}.1`, "uralt\n");
    writeFileSync(file, "x".repeat(5 * 1024 * 1024));
    logConversation(file, 1, record);
    expect(readFileSync(`${file}.1`, "utf8")).toBe("x".repeat(5 * 1024 * 1024));
    expect(readFileSync(file, "utf8").trim().split("\n")).toHaveLength(1);
  });

  it("unbeschreibbares Verzeichnis: kein Wurf, eine Warnung", () => {
    const dir = tmp();
    const file = join(dir, "sub", "conversations.log");
    mkdirSync(join(dir, "sub"));
    chmodSync(join(dir, "sub"), 0o500);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => logConversation(file, 1, record)).not.toThrow();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(existsSync(file)).toBe(false);
  });
});
