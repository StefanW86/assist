import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FAKE_LIVE_KEY, type FakeLive, type LiveEvent, startFakeLive } from "../e2e/fixtures/live-server.ts";
import { connectLive, type LiveEnd, openLiveSession } from "./live-ws.ts";

const SESSION = { model: "gpt-live-1.1", audio: { format: { type: "audio/pcm", rate: 24000 } } };

let fake: FakeLive;
beforeEach(async () => {
  fake = await startFakeLive();
});
afterEach(() => fake.close());

function open(opts: { startTimeoutMs?: number; closeTimeoutMs?: number } = {}) {
  const events: LiveEvent[] = [];
  const ends: LiveEnd[] = [];
  const live = openLiveSession({
    url: fake.url,
    apiKey: FAKE_LIVE_KEY,
    session: SESSION,
    ...opts,
    onEvent: (e) => events.push(e as LiveEvent),
    onEnd: (e) => ends.push(e),
  });
  return { live, events, ends };
}

const socketClosed = () => vi.waitFor(() => expect(fake.sessions[0].socketOpen).toBe(false));

describe("openLiveSession (Fake)", () => {
  it("sendet zuerst session.start mit Bearer-Key; started nach session.started", async () => {
    const { live, events } = open();
    await live.started;
    expect(fake.sessions[0].received[0]).toEqual({ type: "session.start", session: SESSION });
    expect(events[0].type).toBe("session.started");
    live.terminate();
  });

  it("onOpen kommt einmal, bevor session.started eintrifft", async () => {
    const order: string[] = [];
    const live = openLiveSession({ url: fake.url, apiKey: FAKE_LIVE_KEY, session: SESSION, onOpen: () => order.push("open"), onEvent: (e) => order.push((e as LiveEvent).type), onEnd() {} });
    await live.started;
    expect(order.slice(0, 2)).toEqual(["open", "session.started"]);
    expect(order.filter((o) => o === "open")).toHaveLength(1);
    live.terminate();
  });

  it("bereits offener Socket: session.start geht dort hinaus, keine zweite Verbindung, kein onOpen", async () => {
    const ws = connectLive(fake.url, FAKE_LIVE_KEY);
    await new Promise((r) => ws.addEventListener("open", r));
    let opened = 0;
    const live = openLiveSession({ url: fake.url, apiKey: FAKE_LIVE_KEY, session: SESSION, socket: ws, onOpen: () => opened++, onEvent() {}, onEnd() {} });
    await live.started;
    expect(fake.sessions).toHaveLength(1);
    expect(fake.sessions[0].received[0]).toEqual({ type: "session.start", session: SESSION });
    expect(opened).toBe(0);
    live.terminate();
  });

  it("falscher Key: started lehnt ab", async () => {
    const live = openLiveSession({ url: fake.url, apiKey: "sk-falsch", session: SESSION, onEvent() {}, onEnd() {} });
    await expect(live.started).rejects.toThrow();
  });

  it("appendAudio kommt mit identischen Bytes an; Events in Reihenfolge", async () => {
    const { live, events } = open();
    await live.started;
    const pcm = Buffer.from([1, 2, 3, 4, 250, 251]);
    live.appendAudio(pcm);
    await vi.waitFor(() => expect(fake.sessions[0].audio).toHaveLength(1));
    expect(fake.sessions[0].received[1].type).toBe("session.input_audio.append");
    expect(fake.sessions[0].audio[0]).toEqual(pcm);

    fake.sessions[0].emit({ type: "x.eins" });
    fake.sessions[0].emit({ type: "x.zwei" });
    await vi.waitFor(() => expect(events.map((e) => e.type)).toContain("x.zwei"));
    const types = events.map((e) => e.type).filter((t) => t !== "session.output_audio.delta");
    expect(types).toEqual(["session.started", "x.eins", "x.zwei"]);
    expect(live.send({ type: "x.drei" })).toBe(true);
    live.terminate();
  });

  it("close: session.close, onEnd requested mit billedSeconds, Socket zu; zweites close ohne Wirkung", async () => {
    const { live, ends } = open();
    await live.started;
    await live.close();
    const s = fake.sessions[0];
    expect(s.received.map((e) => e.type)).toEqual(["session.start", "session.close"]);
    const usage = s.sent.find((e) => e.type === "session.closed")?.usage as { seconds: number };
    expect(ends).toEqual([{ requested: true, reason: "close_requested", billedSeconds: usage.seconds }]);
    await socketClosed();
    await live.close();
    expect(s.received.filter((e) => e.type === "session.close")).toHaveLength(1);
    expect(ends).toHaveLength(1);
    expect(live.send({ type: "x" })).toBe(false);
  });

  it("ignoreClose: close kehrt nach closeTimeoutMs zurück, Socket zu, billedSeconds null", async () => {
    fake.options.ignoreClose = true;
    const { live, ends } = open({ closeTimeoutMs: 300 });
    await live.started;
    const t0 = Date.now();
    await live.close();
    expect(Date.now() - t0).toBeGreaterThanOrEqual(290);
    expect(Date.now() - t0).toBeLessThan(1500);
    await socketClosed();
    expect(ends).toHaveLength(1);
    expect(ends[0]).toMatchObject({ requested: true, billedSeconds: null });
  });

  it("Gegenstelle beantwortet den Close-Handshake nicht: close() löst auf, onEnd genau einmal", async () => {
    fake.options.ignoreHandshake = true;
    const { live, ends } = open({ closeTimeoutMs: 200 });
    await live.started;
    await Promise.race([live.close(), new Promise((_, rej) => setTimeout(() => rej(new Error("close hängt")), 1500))]);
    expect(ends).toEqual([{ requested: true, reason: "close_requested", billedSeconds: null }]);
    await new Promise((r) => setTimeout(r, 300));
    expect(ends).toHaveLength(1);
  });

  it("Gegenstelle beantwortet den Close-Handshake nicht: terminate() löst onEnd binnen der Frist aus", async () => {
    fake.options.ignoreHandshake = true;
    const { live, ends } = open({ closeTimeoutMs: 200 });
    await live.started;
    live.terminate();
    await vi.waitFor(() => expect(ends).toEqual([{ requested: true, reason: "close_requested", billedSeconds: null }]), { timeout: 1000 });
  });

  it("nicht parsbares Text-Frame wird ignoriert, die Sitzung läuft weiter", async () => {
    const { live, events } = open();
    await live.started;
    fake.sessions[0].emitRaw("{kaputt");
    fake.sessions[0].emit({ type: "x.danach" });
    await vi.waitFor(() => expect(events.map((e) => e.type)).toContain("x.danach"));
    expect(live.send({ type: "x" })).toBe(true);
    live.terminate();
  });

  it("failStart: started lehnt ab, Socket zu, onEnd genau einmal", async () => {
    fake.options.failStart = "invalid_request_error";
    const { live, ends } = open();
    await expect(live.started).rejects.toThrow("invalid_request_error");
    await socketClosed();
    await vi.waitFor(() => expect(ends).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 100));
    expect(ends).toHaveLength(1);
  });

  it("startDelayMs > startTimeoutMs: started lehnt ab, Socket zu, onEnd genau einmal", async () => {
    fake.options.startDelayMs = 500;
    const { live, ends } = open({ startTimeoutMs: 100 });
    await expect(live.started).rejects.toThrow();
    await socketClosed();
    await vi.waitFor(() => expect(ends).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 600));
    expect(ends).toHaveLength(1);
  });

  it("drop: onEnd requested false, connection_lost", async () => {
    const { live, ends } = open();
    await live.started;
    fake.sessions[0].drop();
    await vi.waitFor(() => expect(ends).toEqual([{ requested: false, reason: "connection_lost", billedSeconds: null }]));
  });

  it("unverlangtes session.closed: requested false, reason expired, Socket zu", async () => {
    const { live, ends } = open();
    await live.started;
    fake.sessions[0].emit({ type: "session.closed", reason: "expired", usage: { seconds: 7 } });
    await vi.waitFor(() => expect(ends).toEqual([{ requested: false, reason: "expired", billedSeconds: 7 }]));
    await socketClosed();
  });
});

describe.skipIf(process.env.LIVE_IT !== "1")("openLiveSession (echte API)", () => {
  it("öffnet gpt-live-1.1, sendet 1 s Stille, close → close_requested", { timeout: 20_000 }, async () => {
    const env = parseEnv(readFileSync(".env.preview", "utf8"));
    const ends: LiveEnd[] = [];
    const types: string[] = [];
    const live = openLiveSession({
      url: "wss://api.openai.com/v1/live/sessions",
      apiKey: env.OPENAI_API_KEY!,
      session: SESSION,
      onEvent: (e) => types.push((e as LiveEvent).type),
      onEnd: (e) => ends.push(e),
    });
    const hardStop = setTimeout(() => live.terminate(), 19_000);
    try {
      await live.started;
      for (let i = 0; i < 10; i++) {
        live.appendAudio(Buffer.alloc(4800));
        await new Promise((r) => setTimeout(r, 100));
      }
      await live.close();
      console.log("LIVE_IT:", JSON.stringify(ends), "Events:", [...new Set(types)].join(","));
      expect(types).toContain("session.closed");
      expect(ends).toEqual([{ requested: true, reason: "close_requested", billedSeconds: expect.any(Number) }]);
    } finally {
      clearTimeout(hardStop);
      live.terminate();
    }
  });
});
