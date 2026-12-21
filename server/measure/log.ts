import { appendFileSync, existsSync, renameSync, statSync } from "node:fs";
import type { ConversationRecord } from "../device/conversation.ts";

const MAX_BYTES = 5 * 1024 * 1024;

/** Hängt dem Log eine Zeile zum Gespräch an (ohne Gesprächstexte); ab 5 MB wird die Datei zu `.1`. Fehler werden nur gewarnt. */
export function logConversation(file: string, id: number, c: ConversationRecord): void {
  const line = {
    id,
    at: c.startedAt,
    device: c.deviceName,
    end: c.endReason,
    billedS: c.billedSeconds,
    wallS: c.wallSeconds,
    warm: c.warm,
    openMs: c.openMs,
    startMs: c.setupMs,
    firstInputMs: c.firstInputMs,
    firstOutputMs: c.firstOutputMs,
    outRmsDb: c.outRmsDb,
    outPeakDb: c.outPeakDb,
    rounds: c.rounds.map((r) => ({
      firstAudioMs: r.firstAudioMs,
      answerMs: r.answerMs ?? null,
      backendMs: r.backendMs ?? [],
      tools: r.tools.map(({ name, at, ms }) => ({ name, at, ms })),
      ...(r.backend ? { tokens: r.backend } : {}),
    })),
  };
  try {
    if (existsSync(file) && statSync(file).size >= MAX_BYTES) renameSync(file, `${file}.1`);
    appendFileSync(file, `${JSON.stringify(line)}\n`);
  } catch (e) {
    console.warn("Gesprächs-Log nicht geschrieben:", e instanceof Error ? e.message : e);
  }
}
