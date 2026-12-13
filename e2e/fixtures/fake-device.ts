import { WebSocket } from "ws";

const SAMPLE_RATE = 16000;
const PACKET_MS = 20;
const LOUD_MS = 1000;

export type FakeDevice = { ws: WebSocket; messages: string[]; close(): Promise<void> };

/** Verbindet sich wie das Gerät mit dem Geräte-Port; wartet auf das hello des Servers. */
export async function connectDevice({ port, token }: { port: number; token: string }): Promise<FakeDevice> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/device/ws?token=${token}`);
  const messages: string[] = [];
  ws.on("message", (data, isBinary) => void (!isBinary && messages.push(String(data))));
  await new Promise<void>((resolve, reject) => {
    ws.once("error", reject);
    ws.on("message", function onHello() {
      ws.off("message", onHello);
      resolve();
    });
  });
  return {
    ws,
    messages,
    close: () =>
      new Promise((resolve) => {
        if (ws.readyState === ws.CLOSED) return resolve();
        ws.once("close", () => resolve());
        ws.close();
      }),
  };
}

const loudPacket = () => {
  const samples = (SAMPLE_RATE * PACKET_MS) / 1000;
  const buf = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) buf.writeInt16LE(i % 2 ? 8000 : -8000, i * 2);
  return buf;
};

async function waitFor(device: FakeDevice, match: (message: string) => boolean, timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (!device.messages.some(match)) {
    if (Date.now() - start > timeoutMs) throw new Error("Gerät: erwartete Nachricht kam nicht");
    await new Promise((r) => setTimeout(r, 25));
  }
}

/** Wake, 1 s lauter Ton, Antwort abwarten (listening mit follow_up), stop, trennen. */
export async function runConversation({ port, token }: { port: number; token: string }): Promise<void> {
  const device = await connectDevice({ port, token });
  try {
    device.ws.send(JSON.stringify({ type: "wake" }));
    for (let sent = 0; sent < LOUD_MS; sent += PACKET_MS) {
      device.ws.send(loudPacket());
      await new Promise((r) => setTimeout(r, PACKET_MS));
    }
    await waitFor(device, (m) => m.includes('"listening"') && m.includes('"follow_up":true'));
    device.ws.send(JSON.stringify({ type: "stop" }));
    await waitFor(device, (m) => m.includes('"idle"'));
  } finally {
    await device.close();
  }
}
