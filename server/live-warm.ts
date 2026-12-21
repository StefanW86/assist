import { connectLive } from "./live-ws.ts";

const REFRESH_MS = 4 * 60_000; // OpenAI schließt einen Socket ohne Sitzung nach 300 s
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 60_000;
const STABLE_MS = 10_000; // erst so lange offen gilt die Verbindung als gesund

export type WarmSocket = { start(): void; stop(): void; take(): WebSocket | undefined };

/** Hält einen verbundenen Socket zu GPT Live ohne `session.start` bereit. */
export function createWarmSocket({ url, apiKey, onReady }: { url: string; apiKey: string; /** ein Socket ist offen */ onReady?: () => void }): WarmSocket {
  let running = false;
  let current: WebSocket | undefined;
  let timer: NodeJS.Timeout | undefined;
  let stableTimer: NodeJS.Timeout | undefined;
  let retryMs = RETRY_MIN_MS;

  function connect() {
    const ws = connectLive(url, apiKey);
    current = ws;
    ws.addEventListener("open", () => {
      if (ws !== current) return;
      stableTimer = setTimeout(() => (retryMs = RETRY_MIN_MS), STABLE_MS);
      timer = setTimeout(replace, REFRESH_MS);
      onReady?.();
    });
    ws.addEventListener("close", () => {
      if (ws !== current) return;
      current = undefined;
      clearTimeout(stableTimer);
      clearTimeout(timer);
      timer = setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
    });
  }

  function discard() {
    clearTimeout(stableTimer);
    clearTimeout(timer);
    const ws = current;
    current = undefined;
    ws?.close();
  }

  function replace() {
    discard();
    connect();
  }

  return {
    start() {
      if (running) return;
      running = true;
      connect();
    },
    stop() {
      running = false;
      discard();
    },
    take() {
      if (current?.readyState !== WebSocket.OPEN) return undefined;
      const ws = current;
      clearTimeout(stableTimer);
      clearTimeout(timer);
      retryMs = RETRY_MIN_MS;
      current = undefined;
      connect();
      return ws;
    },
  };
}
