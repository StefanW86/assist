export type LiveEnd = { requested: boolean; reason: string; billedSeconds: number | null };

export type LiveSessionOptions = {
  url: string;
  apiKey: string;
  session: object;
  /** Bereits offener Socket (Bereitschaft); ohne ihn wird eine Verbindung aufgebaut. */
  socket?: WebSocket;
  startTimeoutMs?: number;
  closeTimeoutMs?: number;
  /** Der Socket ist offen, `session.start` geht gleich hinaus. */
  onOpen?(): void;
  onEvent(event: unknown): void;
  onEnd(end: LiveEnd): void;
};

export type LiveSession = {
  started: Promise<void>;
  appendAudio(pcm: Buffer): void;
  send(event: object): boolean;
  close(): Promise<void>;
  terminate(): void;
};

type ServerEvent = { type?: string; reason?: string; usage?: { seconds?: number }; error?: { code?: string } };

export function connectLive(url: string, apiKey: string): WebSocket {
  // Node-WebSocket (undici) nimmt Header im zweiten Argument an; die DOM-Typen kennen das nicht.
  return new WebSocket(url, { headers: { Authorization: `Bearer ${apiKey}` } } as unknown as string[]);
}

export function openLiveSession({ url, apiKey, session, socket, startTimeoutMs = 5000, closeTimeoutMs = 2000, onOpen, onEvent, onEnd }: LiveSessionOptions): LiveSession {
  const ws = socket ?? connectLive(url, apiKey);
  let requested = false;
  let closedEvent: ServerEvent | undefined;
  let closing: Promise<void> | undefined;
  let isStarted = false;

  // Das Ende gilt mit dem close-Ereignis oder, wenn die Gegenseite den Close-Handshake nicht beantwortet, nach closeTimeoutMs.
  let socketGone!: () => void;
  const socketClosed = new Promise<void>((r) => (socketGone = r));
  ws.addEventListener("close", () => socketGone());
  let closeTimer: NodeJS.Timeout | undefined;
  const closeSocket = () => {
    ws.close();
    closeTimer ??= setTimeout(socketGone, closeTimeoutMs);
  };
  let sessionClosed!: () => void;
  const sessionClosedOrGone = Promise.race([new Promise<void>((r) => (sessionClosed = r)), socketClosed]);

  let resolveStarted!: () => void;
  let rejectStarted!: (e: Error) => void;
  const started = new Promise<void>((res, rej) => ((resolveStarted = res), (rejectStarted = rej)));
  started.catch(() => {}); // Aufrufer, die nur beenden, sollen keinen unbehandelten Fehler auslösen
  const failStart = (why: string) => {
    if (isStarted) return;
    rejectStarted(new Error(`live start failed: ${why}`));
    closeSocket();
  };
  const startTimer = setTimeout(() => failStart("timeout"), startTimeoutMs);

  const send = (event: object) => {
    if (ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(event));
    return true;
  };

  if (socket) send({ type: "session.start", session });
  else
    ws.addEventListener("open", () => {
      onOpen?.();
      send({ type: "session.start", session });
    });
  ws.addEventListener("message", (msg) => {
    if (typeof msg.data !== "string") return;
    let event: ServerEvent;
    try {
      event = JSON.parse(msg.data) as ServerEvent;
    } catch {
      return;
    }
    if (event.type === "session.started") {
      clearTimeout(startTimer);
      isStarted = true;
      resolveStarted();
    }
    if (event.type === "error") {
      // Fehlertexte nie loggen: sie können Schlüsselmaterial enthalten
      console.warn(`live: error ${event.error?.code}`);
      failStart(String(event.error?.code));
    }
    if (event.type === "session.closed") {
      closedEvent = event;
      sessionClosed();
      if (!requested) closeSocket(); // der Server schließt den Socket nicht selbst
    }
    onEvent(event);
  });
  void socketClosed.then(() => {
    clearTimeout(startTimer);
    clearTimeout(closeTimer);
    rejectStarted(new Error("live start failed: socket closed"));
    onEnd({
      requested,
      reason: closedEvent?.reason ?? (requested ? "close_requested" : "connection_lost"),
      billedSeconds: closedEvent?.usage?.seconds ?? null,
    });
  });

  return {
    started,
    appendAudio: (pcm) => void send({ type: "session.input_audio.append", audio: pcm.toString("base64") }),
    send,
    close() {
      closing ??= (async () => {
        requested = true;
        if (send({ type: "session.close" })) {
          let timer: NodeJS.Timeout | undefined;
          await Promise.race([sessionClosedOrGone, new Promise<void>((r) => (timer = setTimeout(r, closeTimeoutMs)))]);
          clearTimeout(timer);
        }
        closeSocket();
        await socketClosed;
      })();
      return closing;
    },
    terminate() {
      requested = true;
      closeSocket();
    },
  };
}
