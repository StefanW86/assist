import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { BackendUsage } from "../delegation.ts";

/** US dollars per billed minute of GPT Live. */
export const USD_PER_MINUTE = 0.05;
const KEEP = 500;
const STATS_WINDOW = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Zeiten in ms; `at` und `answerMs` zählen ab dem Wecken bzw. dem letzten lauten Mikrofon-Paket. */
export type Round = {
  user: string;
  assistant: string;
  firstAudioMs: number | null;
  answerMs?: number | null;
  /** Dauer je Modell-Anfrage des Backends. */
  backendMs?: number[];
  tools: { name: string; ms: number; at?: number }[];
  backend?: BackendUsage;
};
export type NewConversation = {
  source: "device" | "browser";
  deviceName: string | null;
  startedAt: string;
  endedAt: string;
  billedSeconds: number | null;
  wallSeconds: number;
  setupMs: number | null;
  endReason: string;
  overLimit: boolean;
  rounds: Round[];
};
export type StoredConversation = NewConversation & { id: number; usd: number };
export type MeasureStore = ReturnType<typeof openMeasureStore>;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT, source TEXT NOT NULL CHECK (source IN ('device','browser')),
  device_name TEXT, started_at TEXT NOT NULL, ended_at TEXT NOT NULL,
  billed_seconds INTEGER, wall_seconds INTEGER NOT NULL, setup_ms INTEGER,
  end_reason TEXT NOT NULL, over_limit INTEGER NOT NULL DEFAULT 0, rounds TEXT NOT NULL);`;
const COLUMNS = `id, source, device_name AS deviceName, started_at AS startedAt, ended_at AS endedAt, billed_seconds AS billedSeconds,
  wall_seconds AS wallSeconds, setup_ms AS setupMs, end_reason AS endReason, over_limit AS overLimit, rounds`;

const usd = (seconds: number) => (seconds * USD_PER_MINUTE) / 60;
const berlinDay = (ms: number) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: "Europe/Berlin" });

function summary(values: number[]) {
  if (!values.length) return { mean: null, p95: null };
  const sorted = [...values].sort((a, b) => a - b);
  const mean = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
  return { mean, p95: sorted[Math.ceil(sorted.length * 0.95) - 1] };
}

/** Opens (and creates) the measurement tables in the given DB file; keeps only the newest 500 conversations. */
export function openMeasureStore(file: string) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);

  const toConversation = (row: Record<string, unknown>): StoredConversation => {
    const { overLimit, rounds, ...rest } = row;
    const c = { ...rest, overLimit: overLimit === 1, rounds: JSON.parse(String(rounds)) } as StoredConversation;
    return { ...c, usd: usd(c.billedSeconds ?? c.wallSeconds) };
  };
  const newest = (limit: number) => db.prepare(`SELECT ${COLUMNS} FROM conversations ORDER BY id DESC LIMIT ?`).all(limit).map(toConversation);

  return {
    add(c: NewConversation): number {
      const { lastInsertRowid } = db.prepare(
        `INSERT INTO conversations (source, device_name, started_at, ended_at, billed_seconds, wall_seconds, setup_ms, end_reason, over_limit, rounds)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(c.source, c.deviceName, c.startedAt, c.endedAt, c.billedSeconds, Math.round(c.wallSeconds), c.setupMs, c.endReason, c.overLimit ? 1 : 0, JSON.stringify(c.rounds));
      db.prepare("DELETE FROM conversations WHERE id NOT IN (SELECT id FROM conversations ORDER BY id DESC LIMIT ?)").run(KEEP);
      return Number(lastInsertRowid);
    },
    list: (limit = 100) => newest(limit),
    stats(now: number) {
      const recent = newest(KEEP);
      const setup = recent.flatMap((c) => (c.setupMs === null ? [] : [c.setupMs])).slice(0, STATS_WINDOW);
      const firstAudio = recent.flatMap((c) => [...c.rounds].reverse().flatMap((r) => (r.firstAudioMs === null ? [] : [r.firstAudioMs]))).slice(0, STATS_WINDOW);
      const sum = (since: (startedMs: number) => boolean) => {
        const seconds = recent.filter((c) => since(Date.parse(c.startedAt))).reduce((a, c) => a + (c.billedSeconds ?? c.wallSeconds), 0);
        return { seconds, usd: usd(seconds) };
      };
      return {
        setupMs: summary(setup),
        firstAudioMs: summary(firstAudio),
        today: sum((t) => berlinDay(t) === berlinDay(now)),
        days30: sum((t) => t >= now - 30 * DAY_MS),
      };
    },
    close: () => db.close(),
  };
}
