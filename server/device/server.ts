import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import WebSocket, { WebSocketServer } from "ws";
import type { Config } from "../config.ts";
import type { SettingsStore } from "../settings/store.ts";
import { MIME } from "../sounds/format.ts";
import type { SoundStore } from "../sounds/store.ts";
import { hello, parseDeviceMessage, type DeviceMessage } from "./protocol.ts";

export type DeviceLink = {
  device: { id: number; name: string };
  send(text: string): void;
  sendAudio(buf: Buffer): void;
  close(): void;
  on(event: "message", cb: (msg: DeviceMessage) => void): void;
  on(event: "audio", cb: (pcm: Buffer) => void): void;
  on(event: "close", cb: () => void): void;
};
export type DeviceServer = Awaited<ReturnType<typeof startDeviceServer>>;

type Connection = { ws: WebSocket; name: string; connectedSince: string };

/** Adresse des Geräte-Ports, wie Geräte ihn erreichen; ohne DEVICE_BIND oder DEVICE_PORT keine. */
export const deviceHost = (config: Pick<Config, "deviceBind" | "devicePort">) =>
  config.deviceBind && config.devicePort ? `${config.deviceBind}:${config.devicePort}` : null;

const SOUND_PATH = /^\/device\/sound\/([^/]+)$/;

const reject = (socket: Duplex, status: string) => {
  socket.write(`HTTP/1.1 ${status}\r\n\r\n`);
  socket.destroy();
};

/**
 * Separate port for devices: `GET /device/ws` with `?token=` and `GET /device/sound/<file>` (random name is the only protection);
 * never logs URL or token. Without `sounds` every sound is 404.
 */
export async function startDeviceServer(opts: { port: number; settings: SettingsStore; sounds?: Pick<SoundStore, "byFile">; onConnect: (link: DeviceLink) => void }) {
  const connections = new Map<number, Connection>();
  const wss = new WebSocketServer({ noServer: true });
  const http = createServer(async (req, res) => {
    const name = req.method === "GET" ? URL.parse(req.url ?? "", "http://device")?.pathname.match(SOUND_PATH)?.[1] : undefined;
    const sound = name ? opts.sounds?.byFile(name) : null;
    const data = sound ? await readFile(sound.path).catch(() => null) : null;
    if (!sound || !data) return void res.writeHead(404).end();
    res.writeHead(200, { "content-type": MIME[sound.format], "content-length": data.length }).end(data);
  });

  http.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    socket.on("error", () => {});
    const url = URL.parse(req.url ?? "", "http://device");
    if (req.method !== "GET" || url?.pathname !== "/device/ws") return reject(socket, "404 Not Found");
    const device = opts.settings.findDeviceByToken(url.searchParams.get("token") ?? "");
    if (!device) return reject(socket, "401 Unauthorized");
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on("error", () => {});
      connections.get(device.id)?.ws.close(4000);
      const conn = { ws, name: device.name, connectedSince: new Date().toISOString() };
      connections.set(device.id, conn);
      const events = new EventEmitter();
      ws.on("message", (data, isBinary) => {
        if (isBinary) return void events.emit("audio", data as Buffer);
        const msg = parseDeviceMessage(String(data));
        if (msg) events.emit("message", msg);
      });
      ws.on("close", () => {
        if (connections.get(device.id) === conn) connections.delete(device.id);
        events.emit("close");
      });
      ws.send(hello(opts.settings.getLive().followUpS * 1000));
      opts.onConnect({
        device: { id: device.id, name: device.name },
        send: (text) => ws.send(text),
        sendAudio: (buf) => ws.send(buf, { binary: true }),
        close: () => ws.close(),
        on: events.on.bind(events),
      });
    });
  });

  await new Promise<void>((resolve) => http.listen(opts.port, resolve));
  return {
    port: (http.address() as { port: number }).port,
    disconnect(id: number) {
      connections.get(id)?.ws.close();
      connections.delete(id);
    },
    send(id: number, text: string) {
      const ws = connections.get(id)?.ws;
      if (ws?.readyState !== WebSocket.OPEN) return false;
      ws.send(text);
      return true;
    },
    status: () => [...connections].map(([id, c]) => ({ id, name: c.name, connectedSince: c.connectedSince })),
    close: () =>
      new Promise<void>((resolve) => {
        for (const c of connections.values()) c.ws.terminate();
        connections.clear();
        wss.close();
        http.close(() => resolve());
      }),
  };
}
