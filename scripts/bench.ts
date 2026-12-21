// Messlauf gegen die echte GPT-Live-API.
// node scripts/bench.ts --env .env.preview [--runs 3] [--backend gpt-6-sol] [--effort none|low|medium|high] [--szenario aufbau|fragen|alle]
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "../server/config.ts";
import { createConversations, type ConversationRecord } from "../server/device/conversation.ts";
import type { DeviceLink } from "../server/device/server.ts";
import { ConfirmationStore } from "../server/ha/guard.ts";
import { createWarmSocket } from "../server/live-warm.ts";
import { openLiveSession } from "../server/live-ws.ts";
import { createMcpClient } from "../server/mcp/client.ts";
import { createRadio } from "../server/radio/radio.ts";
import { openScheduleStore } from "../server/schedule/store.ts";
import { openSettingsStore } from "../server/settings/store.ts";
import { BACKEND_EFFORTS, type BackendEffort, isBackendModel } from "../server/settings/validate.ts";
import { createTools } from "../server/tools.ts";

const { values: args } = parseArgs({ options: { env: { type: "string" }, runs: { type: "string", default: "3" }, backend: { type: "string" }, effort: { type: "string" }, szenario: { type: "string", default: "alle" } } });
if (!args.env) throw new Error("--env fehlt");
process.loadEnvFile(args.env);
const config = loadConfig(process.env);
const runs = Number(args.runs);
const backendArg = args.backend ?? config.liveBackendModel;
if (!isBackendModel(backendArg)) throw new Error("--backend: gpt-6-luna oder gpt-6-sol");
const backend = backendArg;
const effort = (args.effort ?? "low") as BackendEffort;
if (!BACKEND_EFFORTS.includes(effort)) throw new Error("--effort: none, low, medium oder high");
const KEY = "ab".repeat(32);
const READ_ONLY = new Set(["ha_search", "ha_get_state"]);
const QUESTIONS = ["Wie spät ist es?", "Ist das Licht in der Küche an?", "Wie wird das Wetter morgen in Berlin?"];
const AUFBAU_MAX_MS = 12_000;
const FRAGE_MAX_MS = 45_000;
const FOLLOW_UP_QUIET_MS = 1500;
const PACKET_MS = 20;
const PACKET_BYTES = 16 * PACKET_MS * 2;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Sprachausgabe (PCM, 24 kHz, 16 bit mono) auf 16 kHz umgerechnet; je Frage einmal erzeugt und abgelegt. */
async function questionAudio(text: string, i: number): Promise<Buffer> {
  const dir = join(process.env.TMPDIR || "/tmp", "assist-bench");
  const file = join(dir, `frage${i}.pcm16k`);
  if (existsSync(file)) return readFileSync(file);
  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${config.openaiApiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: "gpt-4o-mini-tts", voice: "coral", input: text, response_format: "pcm" }),
  });
  if (!res.ok) throw new Error(`Sprachausgabe fehlgeschlagen: HTTP ${res.status}`);
  const src = Buffer.from(await res.arrayBuffer());
  const n = src.length >> 1;
  const out = Buffer.alloc(Math.floor((n * 2) / 3) * 2);
  for (let k = 0; k < out.length >> 1; k++) {
    const pos = k * 1.5;
    const a = src.readInt16LE(Math.floor(pos) * 2);
    const b = src.readInt16LE(Math.min(Math.floor(pos) + 1, n - 1) * 2);
    out.writeInt16LE(Math.round(a + (b - a) * (pos % 1)), k * 2);
  }
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, out);
  return out;
}

const ha = createMcpClient(config.haMcpUrl, config.haToken);
let warmReady!: () => void;
const warmOpen = new Promise<void>((r) => (warmReady = r));
const warmSocket = config.liveWarm ? createWarmSocket({ url: config.liveWsUrl, apiKey: config.openaiApiKey, onReady: () => warmReady() }) : undefined;
const WARM_OPEN_MAX_MS = 10_000;

type Run = { record: ConversationRecord; executed: string[] };

async function converse(kind: "aufbau" | "frage", question?: Buffer): Promise<Run> {
  const dir = mkdtempSync(join(tmpdir(), "assist-bench-run-"));
  try {
    const settings = openSettingsStore(join(dir, "assist.db"), KEY, backend);
    settings.setLive({ ...settings.getLive(), backendModel: backend, backendEffort: effort, deviceGreeting: kind === "aufbau", deviceFarewell: false });
    const { device } = settings.createDevice("Messlauf");
    const real = createTools({ ha, config, settings, store: new ConfirmationStore(Date.now), schedule: openScheduleStore(join(dir, "assist.db"), Date.now), radio: createRadio({ ha, settings }) });
    const executed: string[] = [];
    const tools = {
      ...real,
      callTool: async (name: string, a: Record<string, unknown>, ctx?: Parameters<typeof real.callTool>[2]) => {
        if (!READ_ONLY.has(name)) return { error: "bench_read_only" };
        executed.push(name);
        return real.callTool(name, a, ctx);
      },
    };

    let resolveEnd!: (r: ConversationRecord) => void;
    const ended = new Promise<ConversationRecord>((r) => (resolveEnd = r));
    let started!: () => void;
    const sessionStarted = new Promise<void>((r) => (started = r));
    const openLive: typeof openLiveSession = (o) => openLiveSession({ ...o, onEvent: (e) => ((e as { type?: string }).type === "session.started" && started(), o.onEvent(e)) });
    const conversations = createConversations({ settings, config, tools, openLive, warmSocket, onEnd: resolveEnd });

    const handlers: Record<string, ((x: never) => void)[]> = {};
    let followUpAt: number | null = null;
    let thinkingAt: number | null = null;
    const link: DeviceLink = {
      device: { id: device.id, name: device.name },
      send(text) {
        const m = JSON.parse(text) as { type?: string; phase?: string; follow_up?: boolean };
        if (m.type !== "phase") return;
        if (m.phase === "listening" && m.follow_up) followUpAt = Date.now();
        if (m.phase === "thinking") thinkingAt = Date.now();
      },
      sendAudio() {},
      close() {},
      on: ((event: string, cb: (x: never) => void) => void (handlers[event] ??= []).push(cb)) as DeviceLink["on"],
    };
    conversations.attach(link);
    const emit = (event: string, x?: unknown) => handlers[event]?.forEach((cb) => cb(x as never));

    const t0 = Date.now();
    emit("message", "wake");
    const silence = Buffer.alloc(PACKET_BYTES);
    let tick = 0;
    // Takt in Echtzeit: Paket i geht zum Zeitpunkt t0 + i * 20 ms.
    const sendPacket = async (pcm: Buffer) => {
      const wait = t0 + tick++ * PACKET_MS - Date.now();
      if (wait > 0) await sleep(wait);
      emit("audio", pcm);
    };
    if (kind === "aufbau") {
      while (followUpAt === null && Date.now() - t0 < AUFBAU_MAX_MS) await sendPacket(silence);
    } else {
      await Promise.race([sessionStarted, sleep(10_000)]);
      // Die Uhr der Frage beginnt, wenn das Gespräch offen ist.
      tick = Math.ceil((Date.now() - t0) / PACKET_MS);
      for (let o = 0; o < question!.length; o += PACKET_BYTES) await sendPacket(Buffer.concat([question!.subarray(o, o + PACKET_BYTES), silence]).subarray(0, PACKET_BYTES));
      const talkEnd = Date.now();
      while (Date.now() - talkEnd < FRAGE_MAX_MS) {
        await sendPacket(silence);
        if (followUpAt !== null && Date.now() - followUpAt >= FOLLOW_UP_QUIET_MS && (thinkingAt ?? 0) < followUpAt) break;
      }
    }
    emit("message", "stop");
    return { record: await ended, executed };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

type Row = Record<string, number | null>;
const rows: Row[] = [];
const num = (v: unknown) => (typeof v === "number" ? v : null);
const sum = (a?: number[]) => (a?.length ? a.reduce((x, y) => x + y, 0) : null);
let billed = 0;
let wall = 0;

function collect(label: string, { record, executed }: Run, run: number, frage?: number) {
  billed += record.billedSeconds ?? 0;
  wall += record.wallSeconds;
  const row: Row = {};
  const put = (k: string, v: unknown) => (row[`${label} ${k}`] = num(v));
  if (frage === undefined) {
    for (const k of ["openMs", "setupMs", "firstOutputMs", "outRmsDb", "outPeakDb"] as const) put(k, record[k]);
  } else {
    // Das Live-Modell kann die Frage in mehrere Runden zerlegen: Werte über alle Runden bilden.
    const rs = record.rounds;
    const first = (pick: (r: (typeof rs)[number]) => unknown) => rs.map((r) => num(pick(r))).find((v) => v !== null) ?? null;
    const backendMs = rs.flatMap((r) => r.backendMs ?? []);
    put("firstAudioMs", first((r) => r.firstAudioMs));
    put("answerMs", first((r) => r.answerMs));
    put("backendMs Summe", sum(backendMs));
    put("backendMs Anzahl", backendMs.length);
    put("Token ein", sum(rs.flatMap((r) => (r.backend ? [r.backend.input] : []))));
    put("Token aus", sum(rs.flatMap((r) => (r.backend ? [r.backend.output] : []))));
    put("ohne Antwort", first((r) => r.answerMs) === null ? 1 : 0);
    put("Frage zerlegt", rs.filter((r) => r.user).length > 1 ? 1 : 0);
    for (const t of rs.flatMap((r) => r.tools ?? [])) put(`Werkzeug ${t.name} ms`, t.ms);
  }
  rows.push(row);
  const text = Object.entries(row).map(([k, v]) => `${k.slice(label.length + 1)}=${v}`).join("  ");
  if (frage !== undefined && row[`${label} Frage zerlegt`] === 1) console.log(`FRAGE ZERLEGT ${label}, Durchgang ${run}: ${record.rounds.length}`);
  if (frage !== undefined && row[`${label} ohne Antwort`] === 1) {
    const talk = record.rounds.map((x, n) => `Runde ${n + 1} Nutzer: "${x.user}" / Assistent: "${x.assistant}"`).join("; ");
    console.log(`OHNE ANTWORT ${label}, Durchgang ${run}: firstAudioMs=${row[`${label} firstAudioMs`]} backendMs Anzahl=${row[`${label} backendMs Anzahl`]} Ende=${record.endReason} ${talk || "keine Runden"}`);
  }
  console.log(`${label}: ${text}  Ende=${record.endReason}${executed.length ? `  ausgeführt=${executed.join(",")}` : ""}`);
}

const szenario = args.szenario;
if (szenario !== "aufbau" && szenario !== "fragen" && szenario !== "alle") throw new Error("--szenario: aufbau|fragen|alle");
const audio = szenario === "aufbau" ? [] : await Promise.all(QUESTIONS.map(questionAudio));
try {
  if (warmSocket) {
    warmSocket.start();
    const opened = await Promise.race([warmOpen.then(() => true), sleep(WARM_OPEN_MAX_MS).then(() => false)]);
    if (!opened) throw new Error(`Bereitschafts-Socket nach ${WARM_OPEN_MAX_MS / 1000} s nicht offen (API-Schlüssel, Netz oder Modell prüfen)`);
  }
  for (let run = 1; run <= runs; run++) {
    if (szenario !== "fragen") collect("Aufbau", await converse("aufbau"), run);
    if (szenario !== "aufbau") for (const [i, q] of QUESTIONS.entries()) collect(`Frage ${i + 1} (${q})`, await converse("frage", audio[i]), run, i);
  }
} finally {
  warmSocket?.stop();
  await ha.close();
}

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const keys = [...new Set(rows.flatMap((r) => Object.keys(r)))];
console.log("\n| Messwert | Median | Minimum | Maximum | Anzahl |\n|---|---|---|---|---|");
for (const k of keys) {
  if (k.endsWith(" ohne Antwort") || k.endsWith(" Frage zerlegt")) {
    const v = rows.flatMap((r) => (r[k] == null ? [] : [r[k]!]));
    console.log(`| ${k} | Anzahl ${v.reduce((a, b) => a + b, 0)} von ${v.length} | - | - | ${v.length} |`);
    continue;
  }
  const v = rows.flatMap((r) => (r[k] === null || r[k] === undefined ? [] : [r[k]!]));
  console.log(v.length ? `| ${k} | ${median(v)} | ${Math.min(...v)} | ${Math.max(...v)} | ${v.length} |` : `| ${k} | null | null | null | 0 |`);
}
console.log(`\nBerechnete Sekunden aller Gespräche: ${billed}; Wanduhr: ${wall.toFixed(1)} s`);
