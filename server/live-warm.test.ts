import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type WebSocket as WsSocket, WebSocketServer } from "ws";
import { FAKE_LIVE_KEY, type FakeLive, startFakeLive } from "../e2e/fixtures/live-server.ts";
import { createWarmSocket } from "./live-warm.ts";

// Echte Wartezeit, auch während Fake-Timer laufen: Netz-Ereignisse brauchen echte Zeit.
const realTimeout = setTimeout;
const tick = (ms = 50) => new Promise((r) => realTimeout(r, ms));
async function until(cond: () => boolean) {
  for (let i = 0; i < 100 && !cond(); i++) await tick(20);
  expect(cond()).toBe(true);
}
const FAKE = { toFake: ["setTimeout", "clearTimeout"] } satisfies Parameters<typeof vi.useFakeTimers>[0];

const cleanup: (() => unknown)[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const fn of cleanup.splice(0).reverse()) await fn();
});

async function fakeLive(): Promise<FakeLive> {
  const fake = await startFakeLive();
  cleanup.push(() => fake.close());
  return fake;
}

/** Zählt Verbindungsversuche; nimmt sie nur an, wenn `accept` gesetzt ist. */
async function countingServer() {
  const http = createServer();
  const wss = new WebSocketServer({ noServer: true });
  const state = { accept: false, attempts: 0, clients: [] as WsSocket[] };
  http.on("upgrade", (req, socket, head) => {
    state.attempts++;
    if (!state.accept) return socket.destroy();
    wss.handleUpgrade(req, socket, head, (ws) => state.clients.push(ws));
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  cleanup.push(() => new Promise((r) => (wss.clients.forEach((c) => c.terminate()), http.close(r))));
  return { url: `ws://127.0.0.1:${(http.address() as AddressInfo).port}/x`, state };
}

describe("createWarmSocket", () => {
  it("hält einen offenen Socket; take vor dem Öffnen liefert nichts, danach den offenen und baut sofort den nächsten auf", async () => {
    const fake = await fakeLive();
    fake.acceptDelayMs = 200;
    const warm = createWarmSocket({ url: fake.url, apiKey: FAKE_LIVE_KEY });
    cleanup.push(() => warm.stop());
    warm.start();
    warm.start();
    expect(warm.take()).toBeUndefined();
    fake.acceptDelayMs = 0;
    await until(() => fake.sessions[0]?.socketOpen === true);
    await tick();
    const ws = warm.take();
    expect(ws?.readyState).toBe(WebSocket.OPEN);
    await until(() => fake.sessions[1]?.socketOpen === true);
    expect(fake.sessions).toHaveLength(2);
    expect(fake.sessions.flatMap((s) => s.received)).toEqual([]);
    ws!.close();
  });

  it("nach 4 min ersetzt (alter geschlossen, genau ein offener); ein entnommener Socket zählt nicht mehr; stop schließt und plant nichts", async () => {
    vi.useFakeTimers(FAKE);
    const fake = await fakeLive();
    const warm = createWarmSocket({ url: fake.url, apiKey: FAKE_LIVE_KEY });
    cleanup.push(() => warm.stop());
    warm.start();
    await until(() => fake.sessions[0]?.socketOpen === true);
    await tick();
    vi.advanceTimersByTime(4 * 60_000 - 1);
    await tick(100);
    expect(fake.sessions).toHaveLength(1);
    vi.advanceTimersByTime(1);
    await until(() => fake.sessions.length === 2 && fake.sessions[1].socketOpen && !fake.sessions[0].socketOpen);
    await tick();

    const taken = warm.take()!;
    await until(() => fake.sessions[2]?.socketOpen === true);
    await tick();
    taken.close();
    await until(() => !fake.sessions[1].socketOpen);
    vi.advanceTimersByTime(2000);
    await tick(100);
    expect(fake.sessions).toHaveLength(3);

    warm.stop();
    await until(() => !fake.sessions[2].socketOpen);
    vi.advanceTimersByTime(10 * 60_000);
    await tick(100);
    expect(fake.sessions).toHaveLength(3);
    expect(warm.take()).toBeUndefined();
  });

  it("nicht erreichbar: Versuche nach 1, 2, 4 … s, höchstens alle 60 s; nach Erfolg und Abbruch wieder nach 1 s; stop plant nichts mehr", async () => {
    vi.useFakeTimers(FAKE);
    const srv = await countingServer();
    const warm = createWarmSocket({ url: srv.url, apiKey: "k" });
    cleanup.push(() => warm.stop());
    warm.start();
    await until(() => srv.state.attempts === 1);
    await tick();
    for (const [i, gap] of [1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000].entries()) {
      vi.advanceTimersByTime(gap - 1);
      await tick();
      expect(srv.state.attempts).toBe(i + 1);
      vi.advanceTimersByTime(1);
      await until(() => srv.state.attempts === i + 2);
      await tick();
    }
    srv.state.accept = true;
    vi.advanceTimersByTime(60_000);
    await until(() => srv.state.clients.length === 1);
    await tick();
    vi.advanceTimersByTime(10_000);
    srv.state.clients[0].terminate();
    await tick(100);
    vi.advanceTimersByTime(999);
    await tick();
    expect(srv.state.attempts).toBe(10);
    vi.advanceTimersByTime(1);
    await until(() => srv.state.attempts === 11);
    await tick();

    srv.state.clients[1].terminate();
    await tick(100);
    warm.stop();
    vi.advanceTimersByTime(10 * 60_000);
    await tick(100);
    expect(srv.state.attempts).toBe(11);
  });

  it("Server schließt sofort nach dem Öffnen: Abstände wachsen 1, 2, 4 s; nach 10 s offen wieder 1 s", async () => {
    vi.useFakeTimers(FAKE);
    const srv = await countingServer();
    srv.state.accept = true;
    const warm = createWarmSocket({ url: srv.url, apiKey: "k" });
    cleanup.push(() => warm.stop());
    warm.start();
    const dropLatest = async (n: number) => {
      await until(() => srv.state.clients.length === n);
      await tick();
      srv.state.clients[n - 1].terminate();
      await tick(100);
    };
    await dropLatest(1);
    for (const [i, gap] of [1000, 2000, 4000].entries()) {
      vi.advanceTimersByTime(gap - 1);
      await tick();
      expect(srv.state.attempts).toBe(i + 1);
      vi.advanceTimersByTime(1);
      await dropLatest(i + 2);
    }
    vi.advanceTimersByTime(8000);
    await until(() => srv.state.clients.length === 5);
    await tick();
    vi.advanceTimersByTime(10_000);
    srv.state.clients[4].terminate();
    await tick(100);
    vi.advanceTimersByTime(999);
    await tick();
    expect(srv.state.attempts).toBe(5);
    vi.advanceTimersByTime(1);
    await until(() => srv.state.attempts === 6);
  });
});
