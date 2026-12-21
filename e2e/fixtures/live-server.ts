import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";

export const FAKE_LIVE_KEY = "sk-e2e-dummy"; // wie OPENAI_API_KEY in e2e/start-app.ts

const PACKET_MS = 100;
const PACKET_BYTES = 4800; // 100 ms PCM s16le mono 24 kHz
const SINE_HZ = 440;
const AMPLITUDE = 8000;

export type LiveEvent = { type: string; [key: string]: unknown };
export type FakeSessionOptions = { startDelayMs: number; failStart: string | null; ignoreClose: boolean; ignoreHandshake: boolean; ignoreStart: boolean };

export type FakeSession = FakeSessionOptions & {
  received: LiveEvent[];
  sent: LiveEvent[];
  audio: Buffer[]; // empfangene Tonbytes, je append ein Eintrag
  readonly socketOpen: boolean;
  speak(ms: number): void;
  emit(event: LiveEvent): void;
  emitRaw(text: string): void;
  drop(): void;
};

export type FakeLive = {
  url: string;
  sessions: FakeSession[];
  /** gilt für alle danach geöffneten Sitzungen: session.start folgt direkt auf den Verbindungsaufbau */
  options: FakeSessionOptions;
  /** Verzögert die Annahme neuer Verbindungen (Verbindung im Aufbau). */
  acceptDelayMs: number;
  close(): Promise<void>;
};

function createSession(ws: WebSocket, options: FakeSessionOptions): FakeSession {
  let startedAt = 0;
  let loudUntil = 0;
  let phase = 0;
  let ticker: NodeJS.Timeout | undefined;

  const packet = () => {
    const buf = Buffer.alloc(PACKET_BYTES);
    if (Date.now() >= loudUntil) return buf;
    for (let i = 0; i < PACKET_BYTES / 2; i++, phase++) {
      buf.writeInt16LE(Math.round(AMPLITUDE * Math.sin((2 * Math.PI * SINE_HZ * phase) / 24000)), i * 2);
    }
    return buf;
  };

  const session: FakeSession = {
    ...options,
    received: [],
    sent: [],
    audio: [],
    get socketOpen() {
      return ws.readyState === ws.OPEN;
    },
    speak: (ms) => void (loudUntil = Date.now() + ms),
    emit(event) {
      session.sent.push(event);
      ws.send(JSON.stringify(event));
    },
    emitRaw: (text) => ws.send(text),
    drop: () => ws.terminate(),
  };

  const start = () => {
    if (session.failStart) {
      session.emit({ type: "error", error: { code: session.failStart, message: "fake start failure" } });
      ws.terminate();
      return;
    }
    startedAt = Date.now();
    if (session.ignoreHandshake) ws.pause(); // liest nichts mehr, beantwortet also auch kein Close-Frame
    session.emit({ type: "session.started", session: { id: `fake_${Date.now()}` } });
    ticker = setInterval(() => session.emit({ type: "session.output_audio.delta", delta: packet().toString("base64") }), PACKET_MS);
  };

  ws.on("message", (data, isBinary) => {
    if (isBinary) return;
    const event = JSON.parse(String(data)) as LiveEvent;
    session.received.push(event);
    if (event.type === "session.start" && !session.ignoreStart) setTimeout(start, session.startDelayMs);
    if (event.type === "session.input_audio.append") session.audio.push(Buffer.from(String(event.audio), "base64"));
    if (event.type === "session.close" && !session.ignoreClose) {
      clearInterval(ticker);
      session.emit({ type: "session.closed", reason: "close_requested", usage: { seconds: Math.ceil((Date.now() - startedAt) / 1000) } });
    }
  });
  ws.on("close", () => clearInterval(ticker));
  return session;
}

export async function startFakeLive(port = 0): Promise<FakeLive> {
  const sessions: FakeSession[] = [];
  const options: FakeSessionOptions = { startDelayMs: 0, failStart: null, ignoreClose: false, ignoreHandshake: false, ignoreStart: false };
  // Gewöhnliche HTTP-Anfragen beantwortet der Server mit 200, damit Playwright ihn als bereit erkennt.
  const http = createServer((_req, res) => res.end("ok"));
  const wss = new WebSocketServer({
    server: http,
    verifyClient: ({ req }: { req: IncomingMessage }, done: (ok: boolean) => void) => {
      const ok = req.headers.authorization === `Bearer ${FAKE_LIVE_KEY}`;
      if (fake.acceptDelayMs) setTimeout(() => done(ok), fake.acceptDelayMs);
      else done(ok);
    },
  });
  wss.on("connection", (ws) => sessions.push(createSession(ws, { ...options })));
  await new Promise<void>((resolve) => http.listen(port, "127.0.0.1", resolve));
  const { port: actual } = http.address() as AddressInfo;
  const fake: FakeLive = {
    url: `ws://127.0.0.1:${actual}/v1/live/sessions`,
    sessions,
    options,
    acceptDelayMs: 0,
    close: () =>
      new Promise((resolve) => {
        for (const ws of wss.clients) ws.terminate();
        wss.close(() => http.close(() => resolve()));
      }),
  };
  return fake;
}

// Drehbuch für E2E: nach dem ersten lauten Ton 1 s sprechen, dann Transkripte senden.
const isLoud = (pcm: Buffer) => {
  for (let i = 0; i + 1 < pcm.length; i += 2) if (Math.abs(pcm.readInt16LE(i)) > 1000) return true;
  return false;
};

if (import.meta.main) {
  const fake = await startFakeLive(Number(process.env.E2E_LIVE_PORT ?? 3214));
  const answered = new WeakSet<FakeSession>();
  setInterval(() => {
    for (const s of fake.sessions) {
      if (answered.has(s) || !s.audio.some(isLoud)) continue;
      answered.add(s);
      s.speak(1000);
      s.emit({ type: "session.input_transcript.delta", delta: "Test" });
      s.emit({ type: "session.output_transcript.delta", delta: "Antwort" });
    }
  }, 50);
  console.log(`Live-Fake läuft auf ${fake.url}`);
}
