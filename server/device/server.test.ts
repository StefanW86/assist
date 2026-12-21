import { readdirSync } from "node:fs";
import { request } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { createApp } from "../app.ts";
import type { Config } from "../config.ts";
import { openSettingsStore, type SettingsStore } from "../settings/store.ts";
import { FLAC, MP3, soundEnv } from "../testing/sounds.ts";
import { startDeviceServer, type DeviceServer } from "./server.ts";

const KEY = "ab".repeat(32);
const config: Config = {
  openaiApiKey: "k",
  appPassword: "geheim",
  sessionSecret: "s3cret",
  haMcpUrl: "http://ha",
  haConfirmEntities: [],
  haEntityAllowlist: null,
  liveBackendModel: "m",
  port: 8080,
  settingsKey: KEY,
  dataDir: "./data",
  liveWsUrl: "wss://live.test/sessions", liveWarm: false,
};

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

async function setup() {
  const settings: SettingsStore = openSettingsStore(":memory:", KEY);
  cleanup.push(() => settings.close());
  const server: DeviceServer = await startDeviceServer({ port: 0, settings, onConnect: () => {} });
  cleanup.push(() => server.close());
  const url = (token?: string) => `ws://127.0.0.1:${server.port}/device/ws${token === undefined ? "" : `?token=${encodeURIComponent(token)}`}`;
  return { settings, server, url };
}

type Client = { ws: WebSocket; first: Promise<string>; closed: Promise<number> };
function connect(url: string): Promise<Client> {
  const ws = new WebSocket(url);
  cleanup.push(() => ws.terminate());
  const first = new Promise<string>((r) => ws.once("message", (d) => r(String(d))));
  const closed = new Promise<number>((r) => ws.once("close", (code) => r(code)));
  return new Promise((resolve, reject) => {
    ws.once("open", () => resolve({ ws, first, closed }));
    ws.once("unexpected-response", (_req, res) => reject(new Error(`status ${res.statusCode}`)));
    ws.once("error", reject);
  });
}

function httpStatus(port: number, method: string, path: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path }, (res) => {
      res.resume();
      resolve(res.statusCode!);
    });
    req.on("error", reject);
    req.end();
  });
}

describe("Geräte-Port", () => {
  it("richtiges Token → Verbindung, erste Nachricht hello mit Fenster aus den Einstellungen", async () => {
    const { settings, server, url } = await setup();
    settings.setLive({ ...settings.getLive(), followUpS: 7 });
    const { device, token } = settings.createDevice("Küche");
    const c = await connect(url(token));
    const hello = JSON.parse(await c.first);
    expect(hello).toMatchObject({ type: "hello", protocol: "va-pipecat", follow_up_ms: 7000 });
    expect(server.status()).toEqual([{ id: device.id, name: "Küche", connectedSince: expect.any(String) }]);
  });

  it("kein, falsches oder gesperrtes Token → 401, keine Verbindung", async () => {
    const { settings, server, url } = await setup();
    const { device, token } = settings.createDevice("Bad");
    settings.updateDevice(device.id, { name: "Bad", enabled: false });
    for (const t of [undefined, "falsch", token]) await expect(connect(url(t))).rejects.toThrow("status 401");
    expect(server.status()).toEqual([]);
  });

  it("andere Pfade und Methoden → 404", async () => {
    const { server } = await setup();
    for (const [m, p] of [["GET", "/"], ["GET", "/api/me"], ["POST", "/api/login"], ["GET", "/device/ws"]]) expect(await httpStatus(server.port, m, p)).toBe(404);
    await expect(connect(`ws://127.0.0.1:${server.port}/anders`)).rejects.toThrow("status 404");
  });

  it("zweite Verbindung desselben Geräts ersetzt die erste (Code 4000)", async () => {
    const { settings, server, url } = await setup();
    const { token } = settings.createDevice("Küche");
    const a = await connect(url(token));
    const b = await connect(url(token));
    expect(await a.closed).toBe(4000);
    expect(b.ws.readyState).toBe(WebSocket.OPEN);
    expect(server.status()).toHaveLength(1);
  });

  it("send(id, text) erreicht das verbundene Gerät, sonst false", async () => {
    const { settings, server, url } = await setup();
    const { device, token } = settings.createDevice("Küche");
    expect(server.send(device.id, "x")).toBe(false);
    const c = await connect(url(token));
    await c.first;
    const next = new Promise<string>((r) => c.ws.once("message", (d) => r(String(d))));
    expect(server.send(device.id, '{"type":"ring"}')).toBe(true);
    expect(await next).toBe('{"type":"ring"}');
    expect(server.send(device.id + 99, "x")).toBe(false);
    c.ws.close();
    await c.closed;
    await vi.waitFor(() => expect(server.send(device.id, "x")).toBe(false));
  });

  it("disconnect(id) trennt", async () => {
    const { settings, server, url } = await setup();
    const { device, token } = settings.createDevice("Küche");
    const c = await connect(url(token));
    server.disconnect(device.id);
    await c.closed;
    expect(server.status()).toEqual([]);
  });

  it("Token erneuern, sperren, löschen über die Route trennt jeweils", async () => {
    const { settings, server, url } = await setup();
    const app = createApp({ config, live: undefined as never, ha: { callTool: async () => null }, settings, onDeviceChanged: (id) => server.disconnect(id) });
    const login = await app.request("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const req = (method: string, path: string, body?: unknown) =>
      app.request(path, { method, headers: { "content-type": "application/json", cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
    let { device, token } = settings.createDevice("Küche");
    const path = `/api/settings/devices/${device.id}`;

    let c = await connect(url(token));
    token = ((await (await req("POST", `${path}/token`)).json()) as { token: string }).token;
    await c.closed;

    c = await connect(url(token));
    await req("PUT", path, { name: "Küche", enabled: false });
    await c.closed;

    await req("PUT", path, { name: "Küche", enabled: true });
    c = await connect(url(token));
    expect((await req("DELETE", path)).status).toBe(204);
    await c.closed;
    expect(server.status()).toEqual([]);
  });

  it("Ping wird beantwortet, 30 min ohne Nachrichten bleibt die Verbindung", async () => {
    const { settings, url } = await setup();
    const c = await connect(url(settings.createDevice("Küche").token));
    await c.first;
    vi.useFakeTimers({ toFake: ["setTimeout", "setInterval", "Date"] });
    vi.advanceTimersByTime(30 * 60_000);
    vi.useRealTimers();
    expect(c.ws.readyState).toBe(WebSocket.OPEN);
    const pong = new Promise<string>((r) => c.ws.once("pong", (d) => r(String(d))));
    c.ws.ping("hallo");
    expect(await pong).toBe("hallo");
  });

  it("Logs enthalten weder Token noch ?token", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const { settings, url } = await setup();
    const { token } = settings.createDevice("Küche");
    await expect(connect(url("falsch-geheim"))).rejects.toThrow();
    const c = await connect(url(token));
    await c.first;
    c.ws.close();
    await c.closed;
    const logged = JSON.stringify(spies.flatMap((s) => s.mock.calls));
    for (const secret of [token, "falsch-geheim", "?token", "token="]) expect(logged).not.toContain(secret);
  });

  it("Hauptport: /device/ws ohne Upgrade, /api/settings ohne Login weiter 401", async () => {
    const settings = openSettingsStore(":memory:", KEY);
    cleanup.push(() => settings.close());
    const app = createApp({ config, live: undefined as never, ha: { callTool: async () => null }, settings });
    const res = await app.request("/device/ws", { headers: { connection: "Upgrade", upgrade: "websocket" } });
    expect(res.status).not.toBe(101);
    expect((await app.request("/api/settings")).status).toBe(401);
  });
});

function httpGet(port: number, method: string, path: string): Promise<{ status: number; type?: string; length?: string; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode!, type: res.headers["content-type"], length: res.headers["content-length"], body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("Geräte-Port: Töne", () => {
  async function soundSetup() {
    const env = soundEnv();
    cleanup.push(env.close);
    const server = await startDeviceServer({ port: 0, settings: env.settings, sounds: env.sounds, onConnect: () => {} });
    cleanup.push(() => server.close());
    env.sounds.add("Gong", MP3);
    env.sounds.add("Glocke", FLAC);
    const files = readdirSync(env.soundDir);
    return { env, server, mp3: files.find((f) => f.endsWith(".mp3"))!, flac: files.find((f) => f.endsWith(".flac"))! };
  }

  it("liefert vorhandene Töne ohne Token mit Typ und Länge", async () => {
    const { server, mp3, flac } = await soundSetup();
    const res = await httpGet(server.port, "GET", `/device/sound/${mp3}`);
    expect(res).toEqual({ status: 200, type: "audio/mpeg", length: String(MP3.length), body: MP3 });
    expect((await httpGet(server.port, "GET", `/device/sound/${flac}`)).type).toBe("audio/flac");
  });

  it("unbekannte Namen, Pfade, andere Methoden → 404; /device/ws verlangt weiter das Token", async () => {
    const { server, mp3 } = await soundSetup();
    const paths = ["/device/sound/unbekannt.mp3", "/device/sound/../assist.db", "/device/sound/%2e%2e%2fassist.db", "/device/sound/", `/device/sound/${mp3}/x`, "/"];
    for (const p of paths) expect((await httpGet(server.port, "GET", p)).status, p).toBe(404);
    expect((await httpGet(server.port, "POST", `/device/sound/${mp3}`)).status).toBe(404);
    await expect(connect(`ws://127.0.0.1:${server.port}/device/ws`)).rejects.toThrow("status 401");
  });
});
