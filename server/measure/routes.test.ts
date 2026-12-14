import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { FAKE_LIVE_KEY, startFakeLive, type FakeSession } from "../../e2e/fixtures/live-server.ts";
import { createApp } from "../app.ts";
import type { Config } from "../config.ts";
import { createConversations } from "../device/conversation.ts";
import { startDeviceServer } from "../device/server.ts";
import { ConfirmationStore } from "../ha/guard.ts";
import { openSettingsStore } from "../settings/store.ts";
import { createRadio } from "../radio/radio.ts";
import { openScheduleStore } from "../schedule/store.ts";
import { createTools } from "../tools.ts";
import { openMeasureStore } from "./store.ts";

const KEY = "ab".repeat(32);
const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0).reverse()) await fn();
});
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function setup() {
  const fake = await startFakeLive();
  cleanup.push(() => fake.close());
  const settings = openSettingsStore(":memory:", KEY);
  cleanup.push(() => settings.close());
  const measure = openMeasureStore(":memory:");
  cleanup.push(() => measure.close());
  settings.setLive({ ...settings.getLive(), model: "gpt-live-1", followUpS: 0.5 });
  const config = {
    openaiApiKey: FAKE_LIVE_KEY,
    liveWsUrl: fake.url,
    liveBackendModel: "m",
    haConfirmEntities: [],
    haEntityAllowlist: null,
    appPassword: "geheim",
    sessionSecret: "s3cret",
  } as unknown as Config;
  const ha = { callTool: async (_n: string, args: Record<string, unknown>) => ({ entity_id: args.entity_id, state: "locked" }) };
  const tools = createTools({ ha, config, settings, store: new ConfirmationStore(Date.now), schedule: openScheduleStore(":memory:", Date.now), radio: createRadio({ ha, settings }) });
  const conversations = createConversations({ settings, config, tools, onEnd: (r) => measure.add({ source: "device", ...r }) });
  cleanup.push(() => conversations.closeAll("shutdown"));
  const devices = await startDeviceServer({ port: 0, settings, onConnect: conversations.attach });
  cleanup.push(() => devices.close());
  const app = createApp({ config, live: undefined as never, ha, settings, tools, measure, devices, conversations });
  const login = await app.request("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const req = (method: string, path: string, body?: unknown, withCookie = true) =>
    app.request(path, { method, headers: { "content-type": "application/json", ...(withCookie ? { cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const getTest = async () => (await req("GET", "/api/test")).json() as Promise<any>;

  async function device(name = "Küche") {
    const { token } = settings.createDevice(name);
    const ws = new WebSocket(`ws://127.0.0.1:${devices.port}/device/ws?token=${token}`);
    cleanup.push(() => ws.terminate());
    const texts: Record<string, unknown>[] = [];
    ws.on("message", (data, isBinary) => !isBinary && texts.push(JSON.parse(String(data))));
    await new Promise((r) => ws.once("open", r));
    await vi.waitFor(() => expect(texts[0]?.type).toBe("hello"));
    return { ws, token, send: (type: string) => ws.send(JSON.stringify({ type })) };
  }
  async function wakeStarted(dev: { send(t: string): void }) {
    const n = fake.sessions.length;
    dev.send("wake");
    await vi.waitFor(() => expect(fake.sessions[n]?.sent.some((e) => e.type === "session.started")).toBe(true));
    return fake.sessions[n];
  }
  return { fake, settings, measure, req, getTest, device, wakeStarted };
}

const say = (s: FakeSession, text: string) => s.emit({ type: "session.input_transcript.delta", delta: text });
const loudMic = (ws: WebSocket) => ws.send(Buffer.from(new Int16Array(320).fill(5000).buffer));

describe("GET /api/test", () => {
  it("Gespräch mit einer Runde und einem Werkzeug erscheint mit allen Messwerten", async () => {
    const env = await setup();
    env.fake.options.startDelayMs = 300;
    const dev = await env.device("Küche");
    const s = await env.wakeStarted(dev);
    loudMic(dev.ws);
    say(s, "Ist die Haustür zu?");
    s.emit({ type: "session.delegation.created" });
    s.emit({ type: "response.event", event: { type: "response.output_item.done", item: { type: "function_call", name: "ha_get_state", call_id: "c1", arguments: JSON.stringify({ entity_id: "lock.haustuer" }) } } });
    await delay(200);
    s.emit({ type: "session.output_transcript.delta", delta: "Ja." });
    s.speak(300);
    await delay(500);
    dev.send("stop");
    await vi.waitFor(async () => expect((await env.getTest()).conversations).toHaveLength(1));
    const body = await env.getTest();
    const c = body.conversations[0];
    expect(c).toMatchObject({ source: "device", deviceName: "Küche", overLimit: false, endReason: "stop" });
    expect(c.setupMs).toBeGreaterThanOrEqual(280);
    expect(c.setupMs).toBeLessThan(600);
    const closed = s.sent.find((e) => e.type === "session.closed")!;
    expect(c.billedSeconds).toBe((closed.usage as { seconds: number }).seconds);
    expect(c.rounds).toHaveLength(1);
    expect(c.rounds[0]).toMatchObject({ user: "Ist die Haustür zu?", assistant: "Ja.", tools: [{ name: "ha_get_state", ms: expect.any(Number) }] });
    expect(c.rounds[0].firstAudioMs).toBeGreaterThanOrEqual(0);
    expect(c.usd).toBeGreaterThan(0);
    expect(body.stats.setupMs.mean).toBe(c.setupMs);
  });

  it("Gerätestatus: verbunden, wake, Sitzung offen, Ende, getrennt", async () => {
    const env = await setup();
    const dev = await env.device("Küche");
    const find = async () => (await env.getTest()).devices.find((d: any) => d.name === "Küche");
    expect(await find()).toMatchObject({ connectedSince: expect.any(String), lastWakeAt: null, sessionOpen: false });
    const s = await env.wakeStarted(dev);
    expect(await find()).toMatchObject({ lastWakeAt: expect.any(String), sessionOpen: true });
    dev.send("stop");
    await vi.waitFor(async () => expect((await find()).sessionOpen).toBe(false));
    expect(s.socketOpen).toBe(false);
    dev.ws.close();
    await vi.waitFor(async () => expect((await find()).connectedSince).toBeNull());
  });

  it("Grund watchdog → overLimit", async () => {
    const env = await setup();
    env.measure.add({ source: "device", deviceName: "Küche", startedAt: new Date().toISOString(), endedAt: new Date().toISOString(), billedSeconds: null, wallSeconds: 70, setupMs: null, endReason: "watchdog", overLimit: true, rounds: [] });
    expect((await env.getTest()).conversations[0]).toMatchObject({ endReason: "watchdog", overLimit: true, billedSeconds: null });
  });

  it("enthält kein Geräte-Token", async () => {
    const env = await setup();
    const dev = await env.device();
    const body = await (await env.req("GET", "/api/test")).text();
    expect(body).not.toContain(dev.token);
    expect(body).not.toMatch(/token/i);
  });
});

describe("POST /api/conversations", () => {
  const valid = {
    startedAt: "2026-12-10T10:00:00.000Z",
    endedAt: "2026-12-10T10:00:30.000Z",
    billedSeconds: 30,
    setupMs: 400,
    endReason: "user",
    rounds: [{ user: "Hallo", assistant: "Hi", firstAudioMs: null, tools: [{ name: "ha_search", ms: 12 }] }],
  };

  it("gültig → 204 und erscheint mit source browser", async () => {
    const env = await setup();
    expect((await env.req("POST", "/api/conversations", valid)).status).toBe(204);
    expect((await env.getTest()).conversations[0]).toMatchObject({ source: "browser", deviceName: null, endReason: "user", billedSeconds: 30, wallSeconds: 30, setupMs: 400, rounds: valid.rounds });
  });

  it("nimmt den Token-Verbrauch des Backends je Runde an", async () => {
    const env = await setup();
    const rounds = [{ ...valid.rounds[0], backend: { requests: 2, input: 15791, cached: 9016, output: 181 } }];
    expect((await env.req("POST", "/api/conversations", { ...valid, rounds })).status).toBe(204);
    expect((await env.getTest()).conversations[0].rounds).toEqual(rounds);
    const bad = [{ ...valid.rounds[0], backend: { requests: 1, input: -1, cached: 0, output: 0 } }];
    expect((await env.req("POST", "/api/conversations", { ...valid, rounds: bad })).status).toBe(400);
  });

  it("größte gültige Meldung (50 Runden mit je 2 × 2000 Zeichen) → 204", async () => {
    const env = await setup();
    const round = { user: "x".repeat(2000), assistant: "y".repeat(2000), firstAudioMs: null, tools: [] };
    expect((await env.req("POST", "/api/conversations", { ...valid, rounds: Array.from({ length: 50 }, () => round) })).status).toBe(204);
  });

  it.each([
    ["Geräte-Grund watchdog", { endReason: "watchdog" }],
    ["51 Runden", { rounds: Array.from({ length: 51 }, () => valid.rounds[0]) }],
    ["negatives setupMs", { setupMs: -1 }],
    ["kein ISO-Datum", { startedAt: "gestern" }],
    ["Text über 2000 Zeichen", { rounds: [{ ...valid.rounds[0], user: "x".repeat(2001) }] }],
  ])("%s → 400", async (_n, patch) => {
    const env = await setup();
    expect((await env.req("POST", "/api/conversations", { ...valid, ...patch })).status).toBe(400);
    expect((await env.getTest()).conversations).toHaveLength(0);
  });

  it("ohne Login beide Routen 401", async () => {
    const env = await setup();
    expect((await env.req("POST", "/api/conversations", valid, false)).status).toBe(401);
    expect((await env.req("GET", "/api/test", undefined, false)).status).toBe(401);
  });
});
