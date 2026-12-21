import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { FAKE_LIVE_KEY, type FakeLive, type FakeSession, type LiveEvent, startFakeLive } from "../../e2e/fixtures/live-server.ts";
import { startMcpFixture } from "../../e2e/fixtures/mcp-server.ts";
import type { Config } from "../config.ts";
import { ConfirmationStore } from "../ha/guard.ts";
import { openLiveSession } from "../live-ws.ts";
import { createWarmSocket } from "../live-warm.ts";
import { createRadio } from "../radio/radio.ts";
import { openScheduleStore } from "../schedule/store.ts";
import { openSettingsStore } from "../settings/store.ts";
import type { LiveSettings } from "../settings/validate.ts";
import { createTools } from "../tools.ts";
import { createConversations, type ConversationRecord } from "./conversation.ts";
import { startDeviceServer } from "./server.ts";

// Die Tests warten in Echtzeit (Nachfrage-Fenster, Stille); mehrere brauchen über 4,5 s und liefen in der CI ins Standardlimit von 5 s.
vi.setConfig({ testTimeout: 15_000 });

const KEY = "ab".repeat(32);
const FOLLOW_UP_S = 0.5;
const IDLE_MS = FOLLOW_UP_S * 1000 + 1500;

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Msg = { at: number; text?: Record<string, unknown>; audio?: Buffer };

async function setup(opts: { sessionMaxS?: number; live?: Partial<LiveSettings>; farewellLimits?: { startMs: number; maxMs: number }; openLive?: typeof openLiveSession; now?: () => number; haDelayMs?: number; warm?: boolean } = {}) {
  const fake: FakeLive = await startFakeLive();
  cleanup.push(() => fake.close());
  const dir = mkdtempSync(join(tmpdir(), "assist-conversation-"));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const settings = openSettingsStore(join(dir, "assist.db"), KEY);
  cleanup.push(() => settings.close());
  const schedule = openScheduleStore(join(dir, "assist.db"), Date.now);
  cleanup.push(() => schedule.close());
  settings.setLive({ ...settings.getLive(), model: "gpt-live-1", backendModel: "gpt-6-sol", followUpS: FOLLOW_UP_S, sessionMaxS: opts.sessionMaxS ?? 60, ...opts.live });
  const config = { openaiApiKey: FAKE_LIVE_KEY, liveWsUrl: fake.url, liveBackendModel: "m", haConfirmEntities: [], haEntityAllowlist: null } as unknown as Config;
  const records: ConversationRecord[] = [];
  // eigene, verstellbare Uhr der Bestätigungen: ein "ja" zählt erst ≥ 1,5 s nach der Rückfrage
  const clock = { offset: 0 };
  const haServices: unknown[] = [];
  const ha = {
    async callTool(name: string, args: Record<string, unknown>) {
      if (opts.haDelayMs) await delay(opts.haDelayMs);
      if (name === "ha_get_state") return { entity_id: args.entity_id, state: "locked", attributes: { friendly_name: "Haustür" } };
      haServices.push(args);
      return { success: true };
    },
  };
  const real = createTools({ ha, config, settings, store: new ConfirmationStore(() => Date.now() + clock.offset), schedule, radio: createRadio({ ha, settings }) });
  const loads: Promise<unknown>[] = [];
  const tools = { ...real, loadSession: () => (loads.push(real.loadSession()), loads.at(-1) as ReturnType<typeof real.loadSession>) };
  const warmSocket = opts.warm ? createWarmSocket({ url: fake.url, apiKey: FAKE_LIVE_KEY }) : undefined;
  const conversations = createConversations({ settings, config, tools, openLive: opts.openLive, now: opts.now, farewellLimits: opts.farewellLimits, warmSocket, onEnd: (r) => records.push(r) });
  cleanup.push(() => conversations.closeAll("shutdown"));
  if (warmSocket) cleanup.push(() => warmSocket.stop());
  const server = await startDeviceServer({ port: 0, settings, onConnect: conversations.attach });
  cleanup.push(() => server.close());

  async function device(name = "Küche") {
    const { token } = settings.createDevice(name);
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/device/ws?token=${token}`);
    cleanup.push(() => ws.terminate());
    const msgs: Msg[] = [];
    ws.on("message", (data, isBinary) => msgs.push(isBinary ? { at: Date.now(), audio: data as Buffer } : { at: Date.now(), text: JSON.parse(String(data)) }));
    await new Promise((r) => ws.once("open", r));
    await vi.waitFor(() => expect(msgs[0]?.text?.type).toBe("hello"));
    const send = (type: string) => ws.send(JSON.stringify({ type }));
    const texts = () => msgs.filter((m) => m.text).map((m) => m.text!);
    const phases = () => texts().filter((t) => t.type === "phase");
    const lastPhase = () => phases().at(-1);
    return { ws, msgs, send, texts, phases, lastPhase };
  }

  return { fake, settings, schedule, records, conversations, device, clock, haServices, loads };
}

type Device = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["device"]>>;

const isFollowUp = (t?: Record<string, unknown>) => t?.phase === "listening" && t.follow_up === true;
const sentAudio = (s: FakeSession) => s.sent.filter((e) => e.type === "session.output_audio.delta").map((e) => Buffer.from(String(e.delta), "base64"));
const isLoud = (buf: Buffer) => buf.some((b) => b !== 0);
const peak = (bufs: Buffer[]) => {
  const all = Buffer.concat(bufs);
  let max = 0;
  for (let i = 0; i + 1 < all.length; i += 2) max = Math.max(max, Math.abs(all.readInt16LE(i)));
  return max;
};
const loudMic = () => Buffer.from(new Int16Array(320).fill(5000).buffer);

async function wakeStarted(env: Awaited<ReturnType<typeof setup>>, dev: Device) {
  const n = env.fake.sessions.length;
  dev.send("wake");
  await vi.waitFor(() => expect(env.fake.sessions[n]?.sent.some((e) => e.type === "session.started")).toBe(true));
  return env.fake.sessions[n];
}

async function answer(dev: Device, s: FakeSession, ms = 300) {
  const before = dev.phases().length;
  s.speak(ms);
  await vi.waitFor(() => expect(isFollowUp(dev.lastPhase())).toBe(true), { timeout: ms + 2000 });
  return dev.phases().slice(before);
}

describe("createConversations", () => {
  it("ohne wake keine Verbindung zum Live-Server, auch mit Ton (30 min Fake-Zeit)", async () => {
    const env = await setup();
    const dev = await env.device();
    for (let i = 0; i < 5; i++) dev.ws.send(Buffer.alloc(1280, 7));
    await delay(100);
    vi.useFakeTimers();
    vi.advanceTimersByTime(30 * 60 * 1000);
    vi.useRealTimers();
    await delay(200);
    expect(env.fake.sessions).toHaveLength(0);
    expect(env.conversations.openCount()).toBe(0);
  });

  it("wake → sofort listening; session.start mit Modell, gespeichertem Backend-Modell und 24 kHz; Ton vor session.started kommt vollständig und in Reihenfolge an", async () => {
    const env = await setup({ live: { backendEffort: "medium" } });
    env.fake.options.startDelayMs = 300;
    const dev = await env.device();
    dev.send("wake");
    for (const level of [100, 200, 300]) dev.ws.send(Buffer.from(new Int16Array(320).fill(level).buffer));
    await vi.waitFor(() => expect(dev.lastPhase()).toEqual({ type: "phase", phase: "listening", turn_id: 1 }));
    await vi.waitFor(() => expect(env.fake.sessions[0]?.received[0]?.type).toBe("session.start"));
    const session = env.fake.sessions[0].received[0].session as { model: string; audio: unknown; delegation: { responses: { model: string; reasoning: unknown } } };
    expect(session.model).toBe("gpt-live-1");
    expect(session.delegation.responses.model).toBe("gpt-6-sol");
    expect(session.delegation.responses.reasoning).toEqual({ effort: "medium" });
    expect(session.audio).toEqual({ format: { type: "audio/pcm", rate: 24000 } });
    expect(env.fake.sessions[0].audio).toHaveLength(0);
    await vi.waitFor(() => expect(Buffer.concat(env.fake.sessions[0].audio).length).toBe(3 * 640 * 1.5));
    const received = Buffer.concat(env.fake.sessions[0].audio);
    const values = Array.from({ length: received.length / 2 }, (_, i) => received.readInt16LE(i * 2));
    for (let i = 1; i < values.length; i++) expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]);
    expect(values.at(-1)).toBe(300);
  });

  it("Antwort: speaking mit um Faktor 3 verstärkten lauten Paketen (Spitze 23 850), nach ≥ 600 ms Stille listening mit follow_up; Stille davor und danach kommt nicht an", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    await delay(300);
    s.speak(500);
    await vi.waitFor(() => expect(isFollowUp(dev.lastPhase())).toBe(true), { timeout: 3000 });
    await delay(400);
    const speakingIdx = dev.msgs.findIndex((m) => m.text?.phase === "speaking");
    const endIdx = dev.msgs.findIndex((m) => isFollowUp(m.text));
    expect(speakingIdx).toBeGreaterThan(0);
    const audioIdx = dev.msgs.flatMap((m, i) => (m.audio ? [i] : []));
    expect(audioIdx.every((i) => i > speakingIdx && i < endIdx)).toBe(true);
    const loud = dev.msgs.filter((m) => m.audio && isLoud(m.audio));
    expect(loud.length).toBeGreaterThanOrEqual(4);
    expect(Math.abs(peak(loud.map((m) => m.audio!)) - 23850)).toBeLessThanOrEqual(30);
    expect(peak(sentAudio(s))).toBeLessThanOrEqual(8000);
    expect(dev.msgs[endIdx].at - loud.at(-1)!.at).toBeGreaterThanOrEqual(600);
    expect(dev.msgs[endIdx].text).toEqual({ type: "phase", phase: "listening", turn_id: 1, follow_up: true });
  });

  it("ohne weiteren Ton nach Fenster + 1,5 s: session.close, idle, follow_up_expired mit billedSeconds", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    await answer(dev, s);
    const windowAt = Date.now();
    await vi.waitFor(() => expect(env.records).toHaveLength(1), { timeout: IDLE_MS + 1000 });
    expect(Date.now() - windowAt).toBeGreaterThanOrEqual(IDLE_MS - 50);
    expect(s.received.some((e) => e.type === "session.close")).toBe(true);
    expect(dev.lastPhase()?.phase).toBe("idle");
    const closed = s.sent.find((e) => e.type === "session.closed") as unknown as { usage: { seconds: number } };
    expect(env.records[0]).toMatchObject({ deviceName: "Küche", endReason: "follow_up_expired", billedSeconds: closed.usage.seconds, overLimit: false, rounds: [] });
    expect(env.records[0].setupMs).toBeGreaterThanOrEqual(0);
    expect(env.conversations.openCount()).toBe(0);
  });

  it("flush vom Gerät beendet sofort mit follow_up_expired", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    await answer(dev, s);
    dev.send("flush");
    await vi.waitFor(() => expect(env.records).toHaveLength(1), { timeout: 500 });
    expect(env.records[0].endReason).toBe("follow_up_expired");
    expect(s.received.some((e) => e.type === "session.close")).toBe(true);
    expect(dev.lastPhase()?.phase).toBe("idle");
  });

  it("flush während laufender Delegation beendet nicht; danach endet flush wieder", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    await answer(dev, s);
    s.emit({ type: "session.delegation.created" } as LiveEvent);
    await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("thinking"));
    const before = dev.phases().length;
    dev.send("flush");
    // das Gerät zeigt nach seinem flush idle: die Phase kommt erneut
    await vi.waitFor(() => expect(dev.phases().slice(before).map((p) => p.phase)).toEqual(["thinking"]));
    await delay(200);
    expect(env.records).toHaveLength(0);
    expect(s.received.some((e) => e.type === "session.close")).toBe(false);

    s.emit({ type: "response.event", event: { type: "response.completed", response: {} } } as LiveEvent);
    await answer(dev, s);
    dev.send("flush");
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["follow_up_expired"]), { timeout: 500 });
  });

  it("Nutzer-Transkript im Fenster → listening ohne follow_up, Zeitgeber neu, zweite Antwort in derselben Sitzung", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    await answer(dev, s);
    await delay(IDLE_MS - 500);
    s.emit({ type: "session.input_transcript.delta", delta: "und" });
    await vi.waitFor(() => expect(dev.lastPhase()).toEqual({ type: "phase", phase: "listening", turn_id: 1 }));
    await delay(1000); // ursprünglicher Ablauf wäre jetzt vorbei
    expect(env.records).toHaveLength(0);
    const phases = await answer(dev, s);
    expect(phases.map((p) => p.phase)).toEqual(["speaking", "listening"]);
    expect(env.fake.sessions).toHaveLength(1);
  });

  it("Delegation: thinking, Überbrückung speaking → thinking, Zeitgeber ruht; nach response.completed und Antwort follow_up", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    s.emit({ type: "session.delegation.created" });
    await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("thinking"));
    s.speak(300);
    await vi.waitFor(() => expect(dev.phases().map((p) => p.phase)).toEqual(["listening", "thinking", "speaking", "thinking"]), { timeout: 2000 });
    await delay(IDLE_MS + 500);
    expect(env.records).toHaveLength(0);
    expect(dev.lastPhase()?.phase).toBe("thinking");
    s.emit({ type: "response.event", event: { type: "response.completed" } });
    const phases = await answer(dev, s);
    expect(phases.map((p) => p.phase)).toEqual(["speaking", "listening"]);
  });

  for (const trigger of ["Nutzer-Transkript", "interrupt vom Gerät"]) {
    it(`${trigger} während speaking → interrupt barge_in, Ausgabe verworfen bis 600 ms Stille`, async () => {
      const env = await setup();
      const dev = await env.device();
      const s = await wakeStarted(env, dev);
      s.speak(1000);
      await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("speaking"));
      await delay(200);
      if (trigger === "interrupt vom Gerät") dev.send("interrupt");
      else s.emit({ type: "session.input_transcript.delta", delta: "Moment mal" });
      await vi.waitFor(() => expect(dev.texts().at(-1)).toEqual({ type: "interrupt", reason: "barge_in", turn_id: 1 }));
      const interruptIdx = dev.msgs.length - 1;
      // Rest der lauten Ausgabe (≤ 800 ms) + Stille (600 ms) = 1400 ms; die Wartezeit liegt ≥ 200 ms hinter dem Ende des
      // Verwerfens und ≥ 250 ms vor dem Leerlauf-Timer (IDLE_MS = 2000 ab Unterbrechung)
      await delay(1700);
      expect(dev.msgs.slice(interruptIdx + 1).filter((m) => m.audio)).toHaveLength(0);
      const phases = await answer(dev, s);
      expect(phases.map((p) => p.phase)).toEqual(["speaking", "listening"]);
    });
  }

  it("deviceName: aktueller Name zum Gesprächsende; nach Löschen des Geräts der Name der Verbindung", async () => {
    const env = await setup();
    const dev = await env.device("Küche");
    const id = env.settings.listDevices()[0].id;
    await wakeStarted(env, dev);
    env.settings.updateDevice(id, { name: "Flur", enabled: true });
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0].deviceName).toBe("Flur");
    await wakeStarted(env, dev);
    env.settings.deleteDevice(id);
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(2));
    expect(env.records[1].deviceName).toBe("Küche");
  });

  it("stop → session.close sofort, Grund stop; Trennen → Grund disconnect", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    dev.send("stop");
    await vi.waitFor(() => expect(s.received.some((e) => e.type === "session.close")).toBe(true), { timeout: 200 });
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["stop"]));
    expect(dev.lastPhase()?.phase).toBe("idle");
    const s2 = await wakeStarted(env, dev);
    dev.ws.close();
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["stop", "disconnect"]));
    expect(s2.received.some((e) => e.type === "session.close")).toBe(true);
  });

  it("Stopp-Wort beendet die Sitzung vor Ablauf des Nachfrage-Fensters mit Grund stop; ein längerer Satz nicht", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    s.emit({ type: "session.input_transcript.delta", delta: "Stopp" } as LiveEvent);
    s.emit({ type: "session.input_transcript.delta", delta: " die Musik" } as LiveEvent);
    await delay(1000);
    expect(s.received.some((e) => e.type === "session.close")).toBe(false);
    s.emit({ type: "session.output_transcript.delta", delta: "Mache ich." } as LiveEvent);
    s.emit({ type: "session.input_transcript.delta", delta: "Okay, danke." } as LiveEvent);
    await vi.waitFor(() => expect(s.received.some((e) => e.type === "session.close")).toBe(true), { timeout: 1200 });
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["stop"]));
    expect(dev.lastPhase()?.phase).toBe("idle");
    expect(env.records[0].rounds.map((r) => r.user)).toEqual(["Stopp die Musik", "Okay, danke."]);
  });

  it("Stopp-Wort kurz vor einem Verbindungsabbruch beendet das nächste Gespräch nicht", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    s.emit({ type: "session.input_transcript.delta", delta: "Stopp" } as LiveEvent);
    s.drop();
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["error"]));
    const s2 = await wakeStarted(env, dev);
    await delay(900);
    expect(dev.lastPhase()?.phase).toBe("listening");
    expect(s2.received.some((e) => e.type === "session.close")).toBe(false);
  });

  it("Aufbau scheitert → error session_failed und idle; nächstes wake funktioniert", async () => {
    const env = await setup();
    env.fake.options.failStart = "boom";
    const dev = await env.device();
    dev.send("wake");
    await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("idle"));
    expect(dev.texts().find((t) => t.type === "error")).toMatchObject({ code: "session_failed", turn_id: 1 });
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["error"]));
    env.fake.options.failStart = null;
    await wakeStarted(env, dev);
    expect(dev.lastPhase()).toEqual({ type: "phase", phase: "listening", turn_id: 2 });
  });

  it("Obergrenze während der Fake spricht → interrupt stopped, idle, Grund limit", async () => {
    const env = await setup({ sessionMaxS: 1 });
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    s.speak(3000);
    await vi.waitFor(() => expect(env.records).toHaveLength(1), { timeout: 2000 });
    expect(env.records[0]).toMatchObject({ endReason: "limit", overLimit: false });
    const tail = dev.texts().slice(-2);
    expect(tail).toEqual([
      { type: "interrupt", reason: "stopped", turn_id: 1 },
      { type: "phase", phase: "idle", turn_id: 1 },
    ]);
  });

  it("Wächter: hängendes Schließen → nach Obergrenze + 10 s Socket zu, Grund watchdog, overLimit", async () => {
    let offset = 0;
    const hangingClose: typeof openLiveSession = (o) => ({ ...openLiveSession(o), close: () => new Promise<void>(() => {}) });
    const env = await setup({ sessionMaxS: 1, openLive: hangingClose, now: () => Date.now() + offset });
    env.fake.options.ignoreClose = true;
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("idle"), { timeout: 2000 });
    await delay(1200);
    expect(s.socketOpen).toBe(true);
    offset = 10_000;
    await vi.waitFor(() => expect(s.socketOpen).toBe(false), { timeout: 2000 });
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0]).toMatchObject({ endReason: "watchdog", overLimit: true });
    expect(env.conversations.openCount()).toBe(0);
  });

  it("closeAll schließt alle offenen Sitzungen; drop() des Live-Servers → idle, Grund error", async () => {
    const env = await setup();
    const a = await env.device("A");
    const b = await env.device("B");
    const sa = await wakeStarted(env, a);
    const sb = await wakeStarted(env, b);
    expect(env.conversations.openCount()).toBe(2);
    await env.conversations.closeAll("shutdown");
    expect(env.conversations.openCount()).toBe(0);
    expect([sa.socketOpen, sb.socketOpen]).toEqual([false, false]);
    expect(env.records.map((r) => r.endReason)).toEqual(["shutdown", "shutdown"]);
    const sc = await wakeStarted(env, a);
    sc.drop();
    await vi.waitFor(() => expect(env.records.at(-1)?.endReason).toBe("error"));
    expect(a.lastPhase()?.phase).toBe("idle");
  });

  it("zweites wake in offener Sitzung → keine zweite Verbindung, turn_id +1", async () => {
    const env = await setup();
    const dev = await env.device();
    await wakeStarted(env, dev);
    dev.send("wake");
    await vi.waitFor(() => expect(dev.lastPhase()).toEqual({ type: "phase", phase: "listening", turn_id: 2 }));
    await delay(200);
    expect(env.fake.sessions).toHaveLength(1);
  });
});

const startSession = (s: FakeSession) => s.received[0].session as { instructions: string; audio: unknown; delegation: { responses: { tools: { name?: string; type: string }[] } } };
// Proxy-Werkzeuge stehen nachladbar in einem Namespace je Server
const toolNames = (s: FakeSession) => startSession(s).delegation.responses.tools.flatMap((t: any) => (t.type === "namespace" ? t.tools : [t])).map((t: any) => t.name ?? t.type);

/** Sendet ein Delegations-Item und liefert die Antwort des Servers samt Anzahl response.create. */
async function delegate(s: FakeSession, item: Record<string, unknown>) {
  const n = s.received.length;
  s.emit({ type: "response.event", event: { type: "response.output_item.done", item } });
  await vi.waitFor(() => expect(s.received.slice(n).some((e) => e.type === "response.create")).toBe(true), { timeout: 5000 });
  await delay(100);
  const after = s.received.slice(n);
  const reply = after.find((e) => e.type === "response.item.create")!.item as Record<string, unknown>;
  return { reply, output: reply.output ? JSON.parse(String(reply.output)) : undefined, creates: after.filter((e) => e.type === "response.create").length };
}

let callId = 0;
const fn = (name: string, args: unknown) => ({ type: "function_call", name, call_id: `c${++callId}`, arguments: typeof args === "string" ? args : JSON.stringify(args) });
const say = (s: FakeSession, text: string) => s.emit({ type: "session.input_transcript.delta", delta: text } as LiveEvent);
const out = (s: FakeSession, delta: string) => s.emit({ type: "session.output_transcript.delta", delta });

describe("Werkzeuge auf dem Geräte-Weg", () => {
  async function withMcp(confirm: "never" | "always") {
    const mcp = await startMcpFixture(0);
    cleanup.push(() => mcp.close());
    const env = await setup();
    const srv = env.settings.createServer({ name: "Liste", url: mcp.url, description: "Einkaufsliste", confirm, enabled: true, mode: "proxy", token: "e2e-token" });
    const dev = await env.device();
    await vi.waitFor(() => expect(env.loads.length).toBeGreaterThan(0));
    await env.loads.at(-1);
    const s = await wakeStarted(env, dev);
    return { env, dev, s, mcp, srv };
  }

  it("session.start: Küchen-Zusatz, 24 kHz, HA-Werkzeuge und Werkzeuge des Proxy-Servers", async () => {
    const { s, srv } = await withMcp("never");
    const session = startSession(s);
    expect(session.instructions).toContain("Du läufst auf dem Lautsprecher „Küche“. Antworte in einem kurzen Satz.");
    expect(session.audio).toEqual({ format: { type: "audio/pcm", rate: 24000 } });
    expect(toolNames(s)).toEqual(expect.arrayContaining(["ha_search", "ha_get_state", "ha_call_service", "confirm_action", `m${srv.id}_artikel_hinzufuegen`]));
  });

  it("timer_set aus der Sitzung des Geräts „Flur“ legt den Timer dort an; der Sprach-Prompt nennt „Flur“", async () => {
    const env = await setup();
    await env.device("Küche");
    const dev = await env.device("Flur");
    const s = await wakeStarted(env, dev);
    expect(startSession(s).instructions).toContain("Flur");
    expect(startSession(s).instructions).not.toContain("Küche");
    const { output } = await delegate(s, fn("timer_set", { duration_s: 300 }));
    expect(output).toMatchObject({ status: "done", entry: { device: "Flur", kind: "timer" } });
    expect(env.schedule.list().map((e) => e.deviceName)).toEqual(["Flur"]);
  });

  it("Radio-Stopp-Satz, auch in zwei Bruchstücken, stoppt den Media Player des Geräts ohne Delegation; andere Sätze nicht", async () => {
    const env = await setup();
    const dev = await env.device();
    const id = env.settings.listDevices()[0].id;
    env.settings.updateDevice(id, { name: "Küche", enabled: true, mediaPlayer: "media_player.kueche" });
    const s = await wakeStarted(env, dev);
    say(s, "Spiele WDR 2");
    out(s, "Alles klar.");
    await delay(100);
    expect(env.haServices).toEqual([]);
    say(s, "Stoppe die");
    out(s, "Alles");
    say(s, "Wiedergabe");
    out(s, "klar, ich stoppe die Wiedergabe.");
    await vi.waitFor(() => expect(env.haServices).toEqual([expect.objectContaining({ service: "media_stop", entity_id: "media_player.kueche" })]));
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0].rounds.flatMap((r) => r.tools.map((t) => t.name))).toEqual(["radio_stop"]);
  });

  it("Proxy-Schreibwerkzeug mit Bestätigung nie → ausgeführt, function_call_output done, genau ein response.create", async () => {
    const { s, srv, mcp } = await withMcp("never");
    const { reply, output, creates } = await delegate(s, fn(`m${srv.id}_artikel_hinzufuegen`, { name: "Milch" }));
    expect(reply.type).toBe("function_call_output");
    expect(output.status).toBe("done");
    expect(creates).toBe(1);
    expect(mcp.calls).toEqual(["artikel_hinzufuegen"]);
  });

  for (const [answerText, executed] of [["ja", true], ["nein", false]] as const) {
    it(`Proxy-Werkzeug mit Bestätigung immer → confirmation_required; nach „${answerText}“ ${executed ? "" : "nicht "}ausgeführt`, async () => {
      const { env, s, srv, mcp } = await withMcp("always");
      const first = await delegate(s, fn(`m${srv.id}_artikel_hinzufuegen`, { name: "Milch" }));
      expect(first.output.status).toBe("confirmation_required");
      expect(mcp.calls).toEqual([]);
      env.clock.offset += 1600;
      say(s, answerText);
      const second = await delegate(s, fn("confirm_action", { action_id: first.output.action_id }));
      expect(mcp.calls).toEqual(executed ? ["artikel_hinzufuegen"] : []);
      expect(second.output).toEqual(executed ? { status: "done" } : { error: "not_confirmed" });
    });
  }

  it("ha_call_service für ein Schloss → confirmation_required ohne HA-Aufruf; ein Ja vor der Rückfrage zählt nicht", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    say(s, "ja");
    const first = await delegate(s, fn("ha_call_service", { domain: "lock", service: "unlock", entity_id: "lock.haustuer" }));
    expect(first.output.status).toBe("confirmation_required");
    env.clock.offset += 1600;
    const second = await delegate(s, fn("confirm_action", { action_id: first.output.action_id }));
    expect(second.output).toEqual({ error: "not_confirmed" });
    expect(env.haServices).toEqual([]);
  });

  it("mcp_approval_request eines Direkt-Servers → abgelehnt mit confirmation_required; nach Ja und erneuter Anfrage freigegeben", async () => {
    const env = await setup();
    const srv = env.settings.createServer({ name: "Pantry", url: "https://pantry.example/mcp", description: "Vorrat", confirm: "always", enabled: true, mode: "direct" });
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    const req = { type: "mcp_approval_request", server_label: `m${srv.id}`, name: "artikel_hinzufuegen", arguments: '{"name":"Milch"}' };
    const first = await delegate(s, { ...req, id: "apr1" });
    expect(first.reply).toMatchObject({ type: "mcp_approval_response", approval_request_id: "apr1", approve: false });
    expect(String(first.reply.reason)).toMatch(/^confirmation_required/);
    env.clock.offset += 1600;
    say(s, "ja");
    const second = await delegate(s, { ...req, id: "apr2" });
    expect(second.reply).toMatchObject({ type: "mcp_approval_response", approval_request_id: "apr2", approve: true });
  });

  it("unbekanntes Werkzeug bzw. kaputte Argumente → unknown_tool bzw. invalid_arguments, Sitzung läuft weiter", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    expect((await delegate(s, fn("gibts_nicht", {}))).output).toEqual({ error: "unknown_tool" });
    expect((await delegate(s, fn("ha_get_state", "{kaputt"))).output).toEqual({ error: "invalid_arguments" });
    expect(env.records).toHaveLength(0);
    expect(env.conversations.openCount()).toBe(1);
  });

  it("langsames Werkzeug nach response.completed: Sitzung endet nicht während des Aufrufs", async () => {
    const env = await setup({ haDelayMs: IDLE_MS + 500 });
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    s.emit({ type: "session.delegation.created" });
    const pending = delegate(s, fn("ha_get_state", { entity_id: "lock.haustuer" }));
    s.emit({ type: "response.event", event: { type: "response.completed" } });
    const { output } = await pending;
    expect(output.state).toBe("locked");
    expect(env.records).toHaveLength(0);
  });

  it("MCP-Server antwortet beim Laden nicht → wake führt sofort zu session.start, ohne dessen Werkzeuge", async () => {
    const hanging = createServer(() => {});
    await new Promise<void>((r) => hanging.listen(0, "127.0.0.1", r));
    cleanup.push(() => new Promise((r) => (hanging.close(r), hanging.closeAllConnections())));
    const env = await setup();
    const srv = env.settings.createServer({ name: "Hängt", url: `http://127.0.0.1:${(hanging.address() as AddressInfo).port}/mcp`, description: "x", confirm: "never", enabled: true, mode: "proxy" });
    const dev = await env.device();
    const t0 = Date.now();
    dev.send("wake");
    await vi.waitFor(() => expect(env.fake.sessions[0]?.received[0]?.type).toBe("session.start"), { timeout: 1000, interval: 10 });
    expect(Date.now() - t0).toBeLessThan(200);
    expect(toolNames(env.fake.sessions[0]).some((n) => n.startsWith(`m${srv.id}_`))).toBe(false);
  });

  it("nach Gesprächsende lädt der Server neu; ein inzwischen deaktivierter Server fehlt im nächsten session.start", async () => {
    const { env, dev, s, srv, mcp } = await withMcp("never");
    expect(toolNames(s)).toContain(`m${srv.id}_liste_lesen`);
    env.settings.updateServer(srv.id, { name: "Liste", url: mcp.url, description: "Einkaufsliste", confirm: "never", enabled: false, mode: "proxy" });
    const loadsBefore = env.loads.length;
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    await vi.waitFor(() => expect(env.loads.length).toBe(loadsBefore + 1));
    await env.loads.at(-1);
    const s2 = await wakeStarted(env, dev);
    expect(toolNames(s2).some((n) => n.startsWith(`m${srv.id}_`))).toBe(false);
    expect(startSession(s2).instructions).not.toContain("Einkaufsliste");
  });

  it("Gesprächsende übergibt je Runde den summierten Token-Verbrauch des Backends", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    const backendDone = (input: number, cached: number, output: number) =>
      s.emit({ type: "response.event", event: { type: "response.completed", response: { usage: { input_tokens: input, input_tokens_details: { cached_tokens: cached }, output_tokens: output } } } });
    say(s, "Ist die Haustür zu?");
    s.emit({ type: "session.delegation.created" });
    backendDone(6687, 0, 161);
    backendDone(9104, 9016, 20);
    say(s, "Danke");
    await delay(100);
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0].rounds.map((r) => r.backend)).toEqual([{ requests: 2, input: 15791, cached: 9016, output: 181 }, undefined]);
  });

  it("Gesprächsende übergibt je Runde Nutzer- und Assistenten-Text und je Werkzeugaufruf Name und Dauer", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    say(s, "Ist die Haustür ");
    say(s, "zu?");
    s.emit({ type: "session.delegation.created" });
    await delegate(s, fn("ha_get_state", { entity_id: "lock.haustuer" }));
    s.emit({ type: "session.output_transcript.delta", delta: "Ja, sie ist " });
    s.emit({ type: "session.output_transcript.delta", delta: "abgeschlossen." });
    say(s, "Danke");
    s.emit({ type: "session.output_transcript.delta", delta: "Gern." });
    await delay(100);
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0].rounds).toEqual([
      { user: "Ist die Haustür zu?", assistant: "Ja, sie ist abgeschlossen.", firstAudioMs: null, tools: [{ name: "ha_get_state", ms: expect.any(Number), at: expect.any(Number) }] },
      { user: "Danke", assistant: "Gern.", firstAudioMs: null, tools: [] },
    ]);
  });

  it("firstAudioMs: vom letzten lauten Mikrofon-Paket bis zum ersten lauten Ausgabe-Paket; leise Pakete zählen nicht", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    dev.ws.send(loudMic());
    await delay(200);
    dev.ws.send(Buffer.from(new Int16Array(320).fill(100).buffer));
    say(s, "Hallo");
    s.emit({ type: "session.output_transcript.delta", delta: "Hi" });
    await delay(150);
    s.speak(300);
    await vi.waitFor(() => expect(isFollowUp(dev.lastPhase())).toBe(true), { timeout: 3000 });
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    const ms = env.records[0].rounds[0].firstAudioMs!;
    expect(ms).toBeGreaterThanOrEqual(300);
    expect(ms).toBeLessThan(1000);
  });

  describe("firstAudioMs bei Ton vor Transkript (feste Uhr)", () => {
    async function clocked() {
      const clock = { t: 1000 };
      const env = await setup({ now: () => clock.t });
      const dev = await env.device();
      const s = await wakeStarted(env, dev);
      const turn = async (micAt: number, audioAt: number, text: string, reply: string) => {
        clock.t = micAt;
        dev.ws.send(loudMic());
        await delay(50);
        clock.t = audioAt;
        s.speak(300);
        await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("speaking"), { timeout: 2000 });
        // Uhr läuft erst weiter, wenn die Antwort begonnen hat; danach beendet die Stille sie.
        await vi.waitFor(() => (clock.t += 100, expect(isFollowUp(dev.lastPhase())).toBe(true)), { timeout: 3000, interval: 10 });
        say(s, text);
        s.emit({ type: "session.output_transcript.delta", delta: reply });
        await delay(50);
      };
      return { env, dev, turn };
    }

    it("erste Runde: Ton vor Transkript → 700 ms in dieser Runde", async () => {
      const { env, dev, turn } = await clocked();
      await turn(1000, 1700, "Hallo", "Hi");
      dev.send("stop");
      await vi.waitFor(() => expect(env.records).toHaveLength(1));
      expect(env.records[0].rounds.map((r) => r.firstAudioMs)).toEqual([700]);
    });

    it("Folgerunde: Ton vor Transkript → Vorrunde bleibt 700, neue Runde 400 ms", async () => {
      const { env, dev, turn } = await clocked();
      await turn(1000, 1700, "Hallo", "Hi");
      await turn(50_000, 50_400, "Danke", "Gern");
      dev.send("stop");
      await vi.waitFor(() => expect(env.records).toHaveLength(1));
      expect(env.records[0].rounds.map((r) => [r.user, r.firstAudioMs])).toEqual([["Hallo", 700], ["Danke", 400]]);
    });
  });
});

describe("Verstärkung am Gerät", () => {
  it("200 %: Faktor 6 mit Begrenzung, lauter als bei 100 %, nie über Vollaussteuerung", async () => {
    const env = await setup({ live: { deviceGainPct: 200 } });
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    await answer(dev, s);
    const got = peak(dev.msgs.filter((m) => m.audio).map((m) => m.audio!));
    expect(got).toBeGreaterThan(23850 + 30);
    expect(got).toBeLessThanOrEqual(32767);
  });
});

describe("Begrüßung am Gerät", () => {
  const startInput = (s: FakeSession) => (s.received[0].session as { input?: { type: string; role: string; content: { type: string; text: string }[] }[] }).input;

  it("an: session.start mit genau einer Entwickler-Nachricht samt Begrüßungsauftrag und Uhrzeit; aus: kein input", async () => {
    const at = Date.UTC(2026, 11, 13, 17, 5); // 18:05 in Berlin
    const on = await setup({ live: { deviceGreeting: true }, now: () => at });
    (await on.device()).send("wake");
    await vi.waitFor(() => expect(on.fake.sessions[0]?.received[0]?.type).toBe("session.start"));
    const input = startInput(on.fake.sessions[0])!;
    expect(input).toEqual([{ type: "message", role: "developer", content: [{ type: "input_text", text: expect.any(String) }] }]);
    expect(input[0].content[0].text).toMatch(/begrüß/i);
    expect(input[0].content[0].text).toContain("18:05");

    const off = await setup();
    (await off.device()).send("wake");
    await vi.waitFor(() => expect(off.fake.sessions[0]?.received[0]?.type).toBe("session.start"));
    expect(off.fake.sessions[0].received[0].session).not.toHaveProperty("input");
  });

  it("vor der ersten Äußerung kommt Mikrofon-Ton bei Live an, auch Stille", async () => {
    const env = await setup({ live: { deviceGreeting: true } });
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    for (let i = 0; i < 3; i++) dev.ws.send(Buffer.alloc(640));
    await vi.waitFor(() => expect(Buffer.concat(s.audio).length).toBe(3 * 640 * 1.5));
    expect(isLoud(Buffer.concat(s.audio))).toBe(false);
  });

  it("Begrüßung läuft über den Ausgabeweg: speaking → listening mit follow_up; Dazwischensprechen unterbricht", async () => {
    const env = await setup({ live: { deviceGreeting: true } });
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    const phases = await answer(dev, s);
    expect(phases.map((p) => p.phase)).toEqual(["speaking", "listening"]);
    expect(isFollowUp(phases[1])).toBe(true);

    const dev2 = await env.device("Flur");
    const s2 = await wakeStarted(env, dev2);
    s2.speak(1000);
    await vi.waitFor(() => expect(dev2.lastPhase()?.phase).toBe("speaking"));
    say(s2, "Moment mal");
    await vi.waitFor(() => expect(dev2.texts().at(-1)).toEqual({ type: "interrupt", reason: "barge_in", turn_id: 1 }));
  });

  it("Messung: Begrüßung als eigene Runde ohne firstAudioMs; die erste Frage misst ab ihrem eigenen lauten Mikrofon-Paket", async () => {
    const clock = { t: 1000 };
    const env = await setup({ live: { deviceGreeting: true }, now: () => clock.t });
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    const spoken = async () => {
      s.speak(300);
      await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("speaking"), { timeout: 2000 });
      await vi.waitFor(() => (clock.t += 100, expect(isFollowUp(dev.lastPhase())).toBe(true)), { timeout: 3000, interval: 10 });
    };
    // Rest des Aktivierungsworts: laut, aber keine Frage
    dev.ws.send(loudMic());
    await delay(50);
    clock.t = 1500;
    out(s, "Guten Abend!");
    await spoken();

    clock.t = 50_000;
    dev.ws.send(loudMic());
    await delay(50);
    say(s, "Wie spät ist es?");
    await delay(50);
    clock.t = 50_400;
    await spoken();
    out(s, "Kurz nach sechs.");
    await delay(50);
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0].rounds).toEqual([
      { user: "", assistant: "Guten Abend!", firstAudioMs: null, tools: [] },
      { user: "Wie spät ist es?", assistant: "Kurz nach sechs.", firstAudioMs: 400, tools: [] },
    ]);
  });
});

describe("Verabschiedung am Gerät", () => {
  const orders = (s: FakeSession) => s.received.filter((e) => e.type === "session.thinking.append");
  const closed = (s: FakeSession) => s.received.some((e) => e.type === "session.close");

  async function started(opts: Parameters<typeof setup>[0] = {}) {
    const env = await setup({ ...opts, live: { deviceFarewell: true, ...opts.live } });
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    return { env, dev, s };
  }
  async function asked(opts?: Parameters<typeof setup>[0]) {
    const ctx = await started(opts);
    say(ctx.s, "Wie spät ist es?");
    out(ctx.s, "Sechs.");
    await answer(ctx.dev, ctx.s);
    return ctx;
  }
  const ordered = (s: FakeSession, timeout = 1500) => vi.waitFor(() => expect(orders(s)).toHaveLength(1), { timeout });

  it("höfliches Stopp-Wort: Auftrag mit delegation_id null, nach der Ausgabe session.close, Grund stop, idle; Text an der letzten Runde", async () => {
    const { env, dev, s } = await asked();
    say(s, "Okay, danke");
    await ordered(s);
    expect(orders(s)[0]).toEqual({ type: "session.thinking.append", delegation_id: null, content: expect.stringMatching(/verabschied/i) });
    expect(closed(s)).toBe(false);
    const before = dev.phases().length;
    out(s, "Tschüss!");
    s.speak(300);
    await vi.waitFor(() => expect(closed(s)).toBe(true), { timeout: 3000 });
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["stop"]));
    expect(dev.phases().slice(before).map((p) => p.phase)).toEqual(["speaking", "idle"]);
    expect(env.records[0].billedSeconds).toEqual(expect.any(Number));
    expect(env.records[0].rounds.map((r) => [r.user, r.assistant])).toEqual([["Wie spät ist es?", "Sechs."], ["Okay, danke", "Tschüss!"]]);
    expect(orders(s)).toHaveLength(1);
  });

  it("Nachfrage-Fenster läuft nach beantworteter Frage ab: Auftrag, Ausgabe, Ende mit follow_up_expired", async () => {
    const { env, s } = await asked();
    await ordered(s, IDLE_MS + 1000);
    expect(closed(s)).toBe(false);
    out(s, "Bis bald!");
    s.speak(300);
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["follow_up_expired"]), { timeout: 3000 });
    expect(env.records[0].rounds.map((r) => [r.user, r.assistant])).toEqual([["Wie spät ist es?", "Sechs. Bis bald!"]]);
  });

  it("Nachfrage-Fenster ohne Nutzer-Äußerung: kein Auftrag, stummes Ende", async () => {
    const { env, s } = await started();
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["follow_up_expired"]), { timeout: IDLE_MS + 1500 });
    expect(orders(s)).toHaveLength(0);
  });

  it("während der Verabschiedung: kein Mikrofon-Ton an Live, kein barge_in; stop vom Gerät beendet sofort", async () => {
    const { env, dev, s } = await asked();
    say(s, "Danke");
    await ordered(s);
    await delay(100);
    const bytes = Buffer.concat(s.audio).length;
    s.speak(1500);
    await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("speaking"));
    for (let i = 0; i < 3; i++) dev.ws.send(loudMic());
    say(s, " Moment mal");
    await delay(300);
    expect(Buffer.concat(s.audio).length).toBe(bytes);
    expect(dev.texts().some((t) => t.type === "interrupt")).toBe(false);
    expect(closed(s)).toBe(false);
    dev.send("stop");
    await vi.waitFor(() => expect(closed(s)).toBe(true), { timeout: 200 });
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["stop"]));
    expect(env.records[0].rounds.map((r) => r.user)).toEqual(["Wie spät ist es?", "Danke"]);
  });

  it("Live-Verbindung bricht während der Verabschiedung ab: der Zeitgeber stört das nächste Gespräch nicht", async () => {
    const { env, dev, s } = await asked({ farewellLimits: { startMs: 400, maxMs: 600 } });
    say(s, "Danke");
    await ordered(s);
    s.drop();
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["error"]));
    const s2 = await wakeStarted(env, dev);
    await delay(700);
    expect(dev.lastPhase()).toEqual({ type: "phase", phase: "listening", turn_id: 2 });
    expect(closed(s2)).toBe(false);
  });

  it("Aktivierungswort während der Verabschiedung: alte Sitzung endet sofort, eine neue hört zu", async () => {
    const { env, dev, s } = await asked();
    say(s, "Danke");
    await ordered(s);
    s.speak(1500);
    await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("speaking"));
    const s2 = await wakeStarted(env, dev);
    expect(closed(s)).toBe(true);
    expect(dev.texts()).toContainEqual({ type: "interrupt", reason: "stopped", turn_id: 2 });
    expect(dev.lastPhase()).toEqual({ type: "phase", phase: "listening", turn_id: 2 });
    dev.ws.send(loudMic());
    await vi.waitFor(() => expect(s2.audio.length).toBeGreaterThan(0));
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["stop"]));
  });

  it("„Danke“ mitten in einer Antwort: deren Rest erreicht das Gerät nicht, der Abschied schon", async () => {
    const { env, dev, s } = await asked();
    s.speak(1800);
    await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("speaking"));
    say(s, "Danke");
    await vi.waitFor(() => expect(dev.texts().at(-1)).toEqual({ type: "interrupt", reason: "barge_in", turn_id: 1 }));
    const idx = dev.msgs.length;
    await ordered(s);
    // Rest der alten Antwort (≤ 1,1 s nach dem Auftrag) und 600 ms Stille abwarten
    await delay(1900);
    expect(dev.msgs.slice(idx).filter((m) => m.audio)).toHaveLength(0);
    expect(closed(s)).toBe(false);
    s.speak(300);
    await vi.waitFor(() => expect(closed(s)).toBe(true), { timeout: 3000 });
    expect(dev.msgs.slice(idx).some((m) => m.audio && isLoud(m.audio))).toBe(true);
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["stop"]));
    // wartet real rund 4,7 s; die Vorgabe von 5 s reißt in der CI
  }, 15_000);

  it("keine Ausgabe binnen der Startgrenze → Ende; Ausgabe über die Höchstdauer → interrupt stopped und Ende", async () => {
    const limits = { farewellLimits: { startMs: 300, maxMs: 600 } };
    const quiet = await asked(limits);
    say(quiet.s, "Danke");
    await ordered(quiet.s);
    const at = Date.now();
    await vi.waitFor(() => expect(closed(quiet.s)).toBe(true), { timeout: 1000 });
    expect(Date.now() - at).toBeGreaterThanOrEqual(250);
    await vi.waitFor(() => expect(quiet.env.records.map((r) => r.endReason)).toEqual(["stop"]));

    const long = await asked(limits);
    say(long.s, "Danke");
    await ordered(long.s);
    long.s.speak(5000);
    await vi.waitFor(() => expect(closed(long.s)).toBe(true), { timeout: 1500 });
    expect(long.dev.texts()).toContainEqual({ type: "interrupt", reason: "stopped", turn_id: 1 });
    expect(long.dev.lastPhase()?.phase).toBe("idle");
  });

  it("hartes Stopp-Wort: kein Auftrag, sofortiges Ende", async () => {
    const hard = await asked();
    say(hard.s, "Stopp");
    await vi.waitFor(() => expect(closed(hard.s)).toBe(true), { timeout: 1200 });
    expect(orders(hard.s)).toHaveLength(0);
  });

  it("flush: kein Auftrag, sofortiges Ende", async () => {
    const flush = await asked();
    flush.dev.send("flush");
    await vi.waitFor(() => expect(closed(flush.s)).toBe(true), { timeout: 200 });
    expect(orders(flush.s)).toHaveLength(0);
  });

  it("höfliches Stopp-Wort bei laufender Delegation: kein Auftrag, sofortiges Ende", async () => {
    const busy = await asked();
    busy.s.emit({ type: "session.delegation.created" });
    await vi.waitFor(() => expect(busy.dev.lastPhase()?.phase).toBe("thinking"));
    say(busy.s, "Danke");
    await vi.waitFor(() => expect(closed(busy.s)).toBe(true), { timeout: 1200 });
    expect(orders(busy.s)).toHaveLength(0);
  });

  it("Schalter aus: höfliches Stopp-Wort beendet stumm und bricht eine eben begonnene Ausgabe ab", async () => {
    const { dev, s } = await asked({ live: { deviceFarewell: false } });
    say(s, "Danke");
    await delay(200);
    s.speak(1500);
    await vi.waitFor(() => expect(closed(s)).toBe(true), { timeout: 1200 });
    expect(orders(s)).toHaveLength(0);
    expect(dev.texts()).toContainEqual({ type: "interrupt", reason: "stopped", turn_id: 1 });
  });
});

describe("loadSession-Läufe", () => {
  it("nur das Ergebnis des zuletzt gestarteten Laufs zählt, auch wenn ein früherer später fertig wird", async () => {
    const settings = openSettingsStore(":memory:", KEY);
    cleanup.push(() => settings.close());
    const runs: ((r: { servers: never[]; tools: object[] }) => void)[] = [];
    const tools = {
      callTool: async () => null,
      approve: async () => false,
      addUtterance() {},
      loadSession: () => new Promise<{ servers: never[]; tools: object[] }>((res) => runs.push(res)),
    } as never;
    const sessions: any[] = [];
    const openLive = ((o: { session: object; onEnd(e: object): void }) => (sessions.push(o.session), { started: Promise.resolve(), appendAudio() {}, send: () => true, close: async () => o.onEnd({ requested: true, reason: "test", billedSeconds: null }), terminate() {} })) as unknown as typeof openLiveSession;
    const config = { openaiApiKey: "k", liveWsUrl: "ws://x", liveBackendModel: "m", haConfirmEntities: [], haEntityAllowlist: null } as unknown as Config;
    const conversations = createConversations({ settings, config, tools, openLive, onEnd() {} });
    cleanup.push(() => conversations.closeAll("shutdown"));
    const handlers: Record<string, (m?: unknown) => void> = {};
    const link = { device: { id: 1, name: "A" }, send() {}, sendAudio() {}, close() {}, on: (e: string, cb: (m?: unknown) => void) => void (handlers[e] = cb) } as never;
    conversations.attach(link);
    conversations.attach(link);
    expect(runs).toHaveLength(2);
    runs[1]({ servers: [], tools: [{ type: "function", name: "neu" }] });
    await delay(10);
    runs[0]({ servers: [], tools: [{ type: "function", name: "alt" }] });
    await delay(10);
    handlers.message("wake");
    const names = (sessions[0].delegation.responses.tools as { name?: string }[]).map((t) => t.name);
    expect(names).toContain("neu");
    expect(names).not.toContain("alt");
  });
});

describe("Zeitachse und Pegel im Gesprächssatz (feste Uhr)", () => {
  const response = async (s: FakeSession, type: string) => {
    s.emit({ type: "response.event", event: { type } });
    await delay(50); // die Uhr bleibt stehen, bis der Server das Ereignis verarbeitet hat
  };

  async function clocked(opts: { startDelayMs?: number } = {}) {
    const clock = { t: 0 };
    const hooked: typeof openLiveSession = (o) =>
      openLiveSession({
        ...o,
        onOpen: () => ((clock.t = 300), o.onOpen?.()),
        onEvent: (e) => ((e as LiveEvent).type === "session.started" && (clock.t = 700), o.onEvent(e)),
      });
    const env = await setup({ now: () => clock.t, openLive: hooked });
    env.fake.options.startDelayMs = opts.startDelayMs ?? 0;
    const dev = await env.device();
    return { env, dev, clock };
  }

  it("Socket bei 300, session.started bei 700, Mikrofon vor dem Start bei 100, erste laute Ausgabe bei 1500", async () => {
    const { env, dev, clock } = await clocked({ startDelayMs: 400 });
    dev.send("wake");
    await vi.waitFor(() => expect(clock.t).toBe(300));
    clock.t = 100;
    dev.ws.send(loudMic());
    await delay(50);
    await vi.waitFor(() => expect(clock.t).toBe(700));
    clock.t = 1500;
    env.fake.sessions[0].speak(300);
    await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("speaking"), { timeout: 2000 });
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0]).toMatchObject({ openMs: 300, setupMs: 700, firstInputMs: 700, firstOutputMs: 1500 });
  });

  it("Aufbau scheitert: nur der eingetretene Zeitpunkt, Endgrund error", async () => {
    const { env, dev } = await clocked();
    env.fake.options.failStart = "server_error";
    dev.send("wake");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0]).toMatchObject({ openMs: 300, setupMs: null, firstInputMs: null, firstOutputMs: null, outRmsDb: null, outPeakDb: null, endReason: "error" });
  });

  it("Frage, Delegation mit zwei Modell-Anfragen und einem Werkzeug: firstAudioMs, answerMs, backendMs, Werkzeug-at", async () => {
    const { env, dev, clock } = await clocked();
    const s = await wakeStarted(env, dev);
    clock.t = 0;
    dev.ws.send(loudMic());
    await delay(50);
    clock.t = 800;
    s.speak(300);
    await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("speaking"), { timeout: 2000 });
    await delay(450); // die Ansage ist vorbei
    say(s, "Ist die Tür zu");
    s.emit({ type: "session.delegation.created" });
    clock.t = 1000;
    await response(s, "response.created");
    clock.t = 1500;
    s.emit({ type: "response.event", event: { type: "response.output_item.done", item: { type: "function_call", name: "ha_get_state", call_id: "c1", arguments: JSON.stringify({ entity_id: "lock.haustuer" }) } } });
    await vi.waitFor(() => expect(s.received.some((e) => e.type === "response.create")).toBe(true), { timeout: 3000 });
    clock.t = 1600;
    await response(s, "response.completed");
    clock.t = 2600;
    await response(s, "response.created");
    clock.t = 3000;
    await response(s, "response.completed");
    await delay(100);
    clock.t = 3200;
    s.speak(300);
    await vi.waitFor(() => expect(env.records[0] ?? sentAudio(s).length).toBeTruthy());
    await delay(300);
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    const r = env.records[0].rounds[0];
    expect(r).toMatchObject({ firstAudioMs: 800, answerMs: 3200, backendMs: [600, 400] });
    expect(r.tools).toEqual([{ name: "ha_get_state", ms: 0, at: 1500 }]);
  });

  it("ohne Delegation: answerMs null, backendMs leer; neue Äußerung vor der Antwort: alte Runde behält null", async () => {
    const { env, dev, clock } = await clocked();
    const s = await wakeStarted(env, dev);
    dev.ws.send(loudMic());
    await delay(50);
    say(s, "Hallo");
    s.emit({ type: "session.output_transcript.delta", delta: "Hi" });
    await delay(50);
    s.emit({ type: "session.delegation.created" });
    say(s, "Eins");
    s.emit({ type: "session.output_transcript.delta", delta: "Moment" });
    await delay(50);
    clock.t = 1000;
    await response(s, "response.created");
    await response(s, "response.completed");
    await delay(50);
    // Delegation fertig, vor der Antwort kommt eine neue Äußerung
    dev.ws.send(loudMic());
    await delay(50);
    say(s, "Zwei");
    s.emit({ type: "session.output_transcript.delta", delta: "Antwort" });
    await delay(50);
    clock.t = 2000;
    s.speak(300);
    await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("speaking"), { timeout: 2000 });
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    const rounds = env.records[0].rounds;
    expect(rounds[0]).toMatchObject({ user: "Hallo" });
    expect(rounds[0].backendMs ?? []).toEqual([]);
    expect(rounds.map((r) => r.answerMs ?? null)).toEqual(rounds.map(() => null));
  });

  it("Delegation kurz inaktiv und wieder aktiv: laute Ausgabe dazwischen zählt nicht als Antwort", async () => {
    const { env, dev, clock } = await clocked();
    const s = await wakeStarted(env, dev);
    clock.t = 0;
    dev.ws.send(loudMic());
    await delay(50);
    say(s, "Ist die Tür zu");
    s.emit({ type: "session.delegation.created" });
    clock.t = 1000;
    await response(s, "response.created");
    clock.t = 2000;
    await response(s, "response.completed"); // Delegation kurz inaktiv
    s.emit({ type: "session.delegation.created" }); // nächster Backend-Schritt
    clock.t = 2100;
    await response(s, "response.created");
    clock.t = 3000;
    s.speak(300);
    await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("speaking"), { timeout: 2000 });
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0].rounds[0].answerMs ?? null).toBeNull();
  });

  it("Fake-Live spricht (Sinus 8000): outPeakDb -12,2, outRmsDb -15,3; ohne laute Ausgabe null", async () => {
    const env = await setup();
    const dev = await env.device();
    const s = await wakeStarted(env, dev);
    s.speak(500);
    await vi.waitFor(() => expect(isFollowUp(dev.lastPhase())).toBe(true), { timeout: 3000 });
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0].outPeakDb).toBeCloseTo(-12.2, 0);
    expect(Math.abs(env.records[0].outPeakDb! + 12.2)).toBeLessThanOrEqual(0.2);
    expect(Math.abs(env.records[0].outRmsDb! + 15.3)).toBeLessThanOrEqual(0.2);

    const quiet = await env.device("Bad");
    await wakeStarted(env, quiet);
    quiet.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(2));
    expect(env.records[1]).toMatchObject({ outPeakDb: null, outRmsDb: null });
  });
});

describe("Bereitschafts-Socket", () => {
  const realTimeout = setTimeout;
  const realDelay = (ms: number) => new Promise((r) => realTimeout(r, ms));
  const gotStart = (s: FakeSession) => s.received.some((e) => e.type === "session.start");
  const idle = (env: { fake: FakeLive }) => env.fake.sessions.filter((s) => s.socketOpen && !gotStart(s));
  const openSessions = (env: { fake: FakeLive }) => env.fake.sessions.filter((s) => s.socketOpen && gotStart(s));
  const level = (l: number) => Buffer.from(new Int16Array(320).fill(l).buffer);

  /** Gerät verbunden und Bereitschafts-Socket auf beiden Seiten offen. */
  async function ready(env: Awaited<ReturnType<typeof setup>>) {
    const dev = await env.device();
    await vi.waitFor(() => expect(idle(env)).toHaveLength(1));
    await delay(100);
    return dev;
  }

  it("Gerät verbindet → genau eine Verbindung ohne session.start; 30 min ohne Wecken, auch mit Ton: nie session.start, nie mehr als eine", async () => {
    const env = await setup({ warm: true });
    const dev = await ready(env);
    expect(env.fake.sessions).toHaveLength(1);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    for (let min = 0; min < 30; min++) {
      dev.ws.send(loudMic());
      vi.advanceTimersByTime(60_000);
      await realDelay(40);
      expect(idle(env).length).toBeLessThanOrEqual(1);
    }
    vi.useRealTimers();
    await vi.waitFor(() => expect(idle(env)).toHaveLength(1));
    expect(env.fake.sessions.some(gotStart)).toBe(false);
    expect(env.conversations.openCount()).toBe(0);
  });

  it("ohne Bereitschafts-Socket (LIVE_WARM=0): Gerät verbindet, ohne Wecken keine Verbindung zu Live", async () => {
    const env = await setup();
    const dev = await env.device();
    dev.ws.send(loudMic());
    await realDelay(300);
    expect(env.fake.sessions).toHaveLength(0);
    expect(env.conversations.openCount()).toBe(0);
  });

  it("wake → session.start auf der bestehenden Verbindung; warm, openMs 0; danach eine zweite Verbindung ohne session.start", async () => {
    const env = await setup({ warm: true });
    const dev = await ready(env);
    dev.send("wake");
    await vi.waitFor(() => expect(env.fake.sessions[0].sent.some((e) => e.type === "session.started")).toBe(true));
    await vi.waitFor(() => expect(env.fake.sessions[1]?.socketOpen).toBe(true));
    expect(gotStart(env.fake.sessions[1])).toBe(false);
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0]).toMatchObject({ warm: true, openMs: 0, endReason: "stop" });
  });

  it("wake, während der Bereitschafts-Socket noch aufbaut → eigene Verbindung, warm false", async () => {
    const env = await setup({ warm: true });
    env.fake.acceptDelayMs = 300;
    const dev = await env.device();
    dev.send("wake");
    env.fake.acceptDelayMs = 0;
    await vi.waitFor(() => expect(env.fake.sessions.find(gotStart)?.sent.some((e) => e.type === "session.started")).toBe(true), { timeout: 2000 });
    expect(dev.lastPhase()).toEqual({ type: "phase", phase: "listening", turn_id: 1 });
    const s = env.fake.sessions.find(gotStart)!;
    await answer(dev, s);
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0].warm).toBe(false);
    expect(env.records[0].openMs).toBeGreaterThan(0);
    expect(env.fake.sessions.filter(gotStart)).toHaveLength(1);
  });

  it("wake ohne Sprache → nach Fenster + 1,5 s session.close, follow_up_expired", async () => {
    const env = await setup({ warm: true });
    const dev = await ready(env);
    const wakeAt = Date.now();
    dev.send("wake");
    await vi.waitFor(() => expect(env.records).toHaveLength(1), { timeout: IDLE_MS + 1000 });
    expect(Date.now() - wakeAt).toBeGreaterThanOrEqual(IDLE_MS - 50);
    expect(env.fake.sessions[0].received.some((e) => e.type === "session.close")).toBe(true);
    expect(env.records[0]).toMatchObject({ warm: true, endReason: "follow_up_expired" });
  });

  it("nach Gesprächsende (stop, Fenster abgelaufen, Trennen) ist keine gestartete Sitzung offen", async () => {
    const env = await setup({ warm: true });
    const dev = await ready(env);
    dev.send("wake");
    await vi.waitFor(() => expect(openSessions(env)).toHaveLength(1));
    dev.send("stop");
    await vi.waitFor(() => expect(openSessions(env)).toHaveLength(0));
    await vi.waitFor(() => expect(idle(env)).toHaveLength(1));
    await delay(100);
    dev.send("wake");
    await vi.waitFor(() => expect(env.records).toHaveLength(2), { timeout: IDLE_MS + 1000 });
    await vi.waitFor(() => expect(openSessions(env)).toHaveLength(0));
    await vi.waitFor(() => expect(idle(env)).toHaveLength(1));
    await delay(100);
    dev.send("wake");
    await vi.waitFor(() => expect(openSessions(env)).toHaveLength(1));
    dev.ws.terminate();
    await vi.waitFor(() => expect(env.records).toHaveLength(3));
    await vi.waitFor(() => expect(openSessions(env)).toHaveLength(0));
    expect(env.records.map((r) => [r.warm, r.endReason])).toEqual([
      [true, "stop"],
      [true, "follow_up_expired"],
      [true, "disconnect"],
    ]);
  });

  for (const variant of ["antwortet nicht", "bricht vor session.started ab"] as const) {
    it(`Bereitschafts-Socket ${variant} → frische Verbindung mit session.start, Ton vollständig und in Reihenfolge, kein error`, async () => {
      // Fenster länger als die Startfrist des Bereitschafts-Sockets
      const env = await setup({ warm: true, live: { followUpS: 5 } });
      env.fake.options.ignoreStart = true;
      const dev = await ready(env);
      env.fake.options.ignoreStart = false;
      const first = env.fake.sessions[0];
      const wakeAt = Date.now();
      dev.send("wake");
      for (const l of [100, 200, 300]) dev.ws.send(level(l));
      await vi.waitFor(() => expect(gotStart(first)).toBe(true));
      if (variant === "bricht vor session.started ab") first.drop();
      await vi.waitFor(() => expect(first.socketOpen).toBe(false), { timeout: 3000 });
      if (variant === "antwortet nicht") expect(Date.now() - wakeAt).toBeGreaterThanOrEqual(1950);
      for (const l of [400, 500]) dev.ws.send(level(l));
      const fresh = () => env.fake.sessions.find((s) => s !== first && gotStart(s));
      await vi.waitFor(() => expect(fresh()?.sent.some((e) => e.type === "session.started")).toBe(true), { timeout: 2000 });
      await vi.waitFor(() => expect(Buffer.concat(fresh()!.audio).length).toBe(5 * 640 * 1.5));
      const received = Buffer.concat(fresh()!.audio);
      const values = Array.from({ length: received.length / 2 }, (_, i) => received.readInt16LE(i * 2));
      for (let i = 1; i < values.length; i++) expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]);
      expect(values.at(-1)).toBe(500);
      expect(dev.texts().some((t) => t.type === "error")).toBe(false);
      expect(dev.lastPhase()?.phase).toBe("listening");
      dev.send("stop");
      await vi.waitFor(() => expect(env.records).toHaveLength(1));
      expect(env.records[0]).toMatchObject({ warm: false, endReason: "stop" });
      expect(openSessions(env)).toHaveLength(0);
    });
  }

  it("Rückfall: Nachfrage-Fenster beginnt mit dem Wechsel neu, die Frage nach dem Ablauf ab Wecken wird noch beantwortet", async () => {
    // Fenster 1 s → Timer 2,5 s; der Rückfall kommt nach 2 s Startfrist
    const env = await setup({ warm: true, live: { followUpS: 1 } });
    env.fake.options.ignoreStart = true;
    const dev = await ready(env);
    env.fake.options.ignoreStart = false;
    const first = env.fake.sessions[0];
    const wakeAt = Date.now();
    dev.send("wake");
    await vi.waitFor(() => expect(gotStart(first)).toBe(true));
    await vi.waitFor(() => expect(first.socketOpen).toBe(false), { timeout: 3000 });
    const fresh = () => env.fake.sessions.find((s) => s !== first && gotStart(s));
    await vi.waitFor(() => expect(fresh()?.sent.some((e) => e.type === "session.started")).toBe(true), { timeout: 2000 });
    await delay(Math.max(0, wakeAt + 2800 - Date.now()));
    expect(env.records).toHaveLength(0);
    expect(openSessions(env)).toHaveLength(1);
    expect(dev.lastPhase()?.phase).toBe("listening");
    dev.send("stop");
    await vi.waitFor(() => expect(env.records).toHaveLength(1));
    expect(env.records[0]).toMatchObject({ warm: false, endReason: "stop" });
  });

  it("Rückfall scheitert ebenfalls → error session_failed und idle; nächstes Wecken funktioniert", async () => {
    const env = await setup({ warm: true, live: { followUpS: 5 } });
    env.fake.options.ignoreStart = true;
    const dev = await ready(env);
    env.fake.options.ignoreStart = false;
    env.fake.options.failStart = "boom";
    dev.send("wake");
    await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("idle"), { timeout: 4000 });
    expect(dev.texts().find((t) => t.type === "error")).toMatchObject({ code: "session_failed", turn_id: 1 });
    await vi.waitFor(() => expect(env.records.map((r) => r.endReason)).toEqual(["error"]));
    env.fake.options.failStart = null;
    for (const s of env.fake.sessions) s.failStart = null;
    await delay(100);
    dev.send("wake");
    await vi.waitFor(() => expect(env.fake.sessions.filter((s) => s.sent.some((e) => e.type === "session.started"))).toHaveLength(1), { timeout: 3000 });
    expect(dev.lastPhase()).toEqual({ type: "phase", phase: "listening", turn_id: 2 });
  });

  it("zwei Geräte: ein Socket; letztes Gerät trennt → geschlossen und kein neuer; neues Gerät → wieder einer", async () => {
    const env = await setup({ warm: true });
    const a = await ready(env);
    const b = await env.device("Flur");
    await delay(200);
    expect(env.fake.sessions).toHaveLength(1);
    a.ws.terminate();
    await delay(200);
    expect(idle(env)).toHaveLength(1);
    b.ws.terminate();
    await vi.waitFor(() => expect(idle(env)).toHaveLength(0));
    await delay(1500);
    expect(env.fake.sessions).toHaveLength(1);
    await env.device("Bad");
    await vi.waitFor(() => expect(idle(env)).toHaveLength(1));
    expect(env.fake.sessions).toHaveLength(2);
  });
});
