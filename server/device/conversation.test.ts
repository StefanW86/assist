import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { FAKE_LIVE_KEY, type FakeLive, type FakeSession, startFakeLive } from "../../e2e/fixtures/live-server.ts";
import type { Config } from "../config.ts";
import { openLiveSession } from "../live-ws.ts";
import { openSettingsStore } from "../settings/store.ts";
import { createConversations, type ConversationRecord } from "./conversation.ts";
import { startDeviceServer } from "./server.ts";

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

async function setup(opts: { sessionMaxS?: number; openLive?: typeof openLiveSession; now?: () => number } = {}) {
  const fake: FakeLive = await startFakeLive();
  cleanup.push(() => fake.close());
  const settings = openSettingsStore(":memory:", KEY);
  cleanup.push(() => settings.close());
  settings.setLive({ model: "gpt-live-1", followUpS: FOLLOW_UP_S, sessionMaxS: opts.sessionMaxS ?? 60, browserIdleS: 20 });
  const config = { openaiApiKey: FAKE_LIVE_KEY, liveWsUrl: fake.url, liveBackendModel: "m" } as Config;
  const records: ConversationRecord[] = [];
  const conversations = createConversations({ settings, config, openLive: opts.openLive, now: opts.now, onEnd: (r) => records.push(r) });
  cleanup.push(() => conversations.closeAll("shutdown"));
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

  return { fake, settings, records, conversations, device };
}

type Device = Awaited<ReturnType<Awaited<ReturnType<typeof setup>>["device"]>>;

const isFollowUp = (t?: Record<string, unknown>) => t?.phase === "listening" && t.follow_up === true;
const sentAudio = (s: FakeSession) => s.sent.filter((e) => e.type === "session.output_audio.delta").map((e) => Buffer.from(String(e.delta), "base64"));
const isLoud = (buf: Buffer) => buf.some((b) => b !== 0);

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

  it("wake → sofort listening; session.start mit Modell und 24 kHz; Ton vor session.started kommt vollständig und in Reihenfolge an", async () => {
    const env = await setup();
    env.fake.options.startDelayMs = 300;
    const dev = await env.device();
    dev.send("wake");
    for (const level of [100, 200, 300]) dev.ws.send(Buffer.from(new Int16Array(320).fill(level).buffer));
    await vi.waitFor(() => expect(dev.lastPhase()).toEqual({ type: "phase", phase: "listening", turn_id: 1 }));
    await vi.waitFor(() => expect(env.fake.sessions[0]?.received[0]?.type).toBe("session.start"));
    const session = env.fake.sessions[0].received[0].session as { model: string; audio: unknown };
    expect(session.model).toBe("gpt-live-1");
    expect(session.audio).toEqual({ format: { type: "audio/pcm", rate: 24000 } });
    expect(env.fake.sessions[0].audio).toHaveLength(0);
    await vi.waitFor(() => expect(Buffer.concat(env.fake.sessions[0].audio).length).toBe(3 * 640 * 1.5));
    const received = Buffer.concat(env.fake.sessions[0].audio);
    const values = Array.from({ length: received.length / 2 }, (_, i) => received.readInt16LE(i * 2));
    for (let i = 1; i < values.length; i++) expect(values[i]).toBeGreaterThanOrEqual(values[i - 1]);
    expect(values.at(-1)).toBe(300);
  });

  it("Antwort: speaking mit unveränderten lauten Paketen, nach ≥ 600 ms Stille listening mit follow_up; Stille davor und danach kommt nicht an", async () => {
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
    const sent = sentAudio(s);
    for (const m of loud) expect(sent.some((b) => b.equals(m.audio!))).toBe(true);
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
      s.speak(1500);
      await vi.waitFor(() => expect(dev.lastPhase()?.phase).toBe("speaking"));
      await delay(200);
      if (trigger === "interrupt vom Gerät") dev.send("interrupt");
      else s.emit({ type: "session.input_transcript.delta", delta: "halt" });
      await vi.waitFor(() => expect(dev.texts().at(-1)).toEqual({ type: "interrupt", reason: "barge_in", turn_id: 1 }));
      const interruptIdx = dev.msgs.length - 1;
      await delay(1300 + 600); // Rest der lauten Ausgabe + Stille
      expect(dev.msgs.slice(interruptIdx + 1).filter((m) => m.audio)).toHaveLength(0);
      const phases = await answer(dev, s);
      expect(phases.map((p) => p.phase)).toEqual(["speaking", "listening"]);
    });
  }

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
