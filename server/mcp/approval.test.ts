import { describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import type { Config } from "../config.ts";
import { openSettingsStore } from "../settings/store.ts";

const config: Config = {
  openaiApiKey: "k",
  appPassword: "geheim",
  sessionSecret: "s3cret",
  haMcpUrl: "http://ha",
  haConfirmEntities: [],
  haEntityAllowlist: null,
  liveBackendModel: "m",
  port: 8080,
  settingsKey: "ab".repeat(32),
  dataDir: "./data", liveWsUrl: "wss://live.test/sessions", liveWarm: false,
};

async function setup() {
  const settings = openSettingsStore(":memory:", config.settingsKey);
  const srv = { url: "https://x.example/mcp", description: "", confirm: "writes", enabled: true } as const;
  const direct = settings.createServer({ ...srv, name: "MyPantry", mode: "direct" });
  const proxy = settings.createServer({ ...srv, name: "Proxy", mode: "proxy" });
  const off = settings.createServer({ ...srv, name: "Aus", mode: "direct", enabled: false });
  let t = 0;
  const app = createApp({ config, live: { create: async () => ({ id: "x", sdp: "y" }) }, ha: { callTool: async () => null }, settings, now: () => t });
  const login = await app.request("/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ password: "geheim" }) });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const post = async (path: string, body: unknown) => {
    const r = await app.request(path, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) });
    return r.status === 204 ? null : (r.json() as Promise<any>);
  };
  const label = `m${direct.id}`;
  const approval = (args: unknown = { name: "Milch", menge: 2 }, server_label = label) =>
    post("/api/mcp/approval", { server_label, name: "artikel_hinzufuegen", arguments: args });
  const say = (text: string) => post("/api/transcript", { text });
  return { approval, say, advance: (ms: number) => (t += ms), proxy, off };
}

const REQUIRED = {
  approve: false,
  reason: "confirmation_required: MyPantry: artikel_hinzufuegen. Frage den Nutzer. Stimmt er frisch zu, stelle denselben Aufruf erneut.",
};

describe("POST /api/mcp/approval", () => {
  it("erste Anfrage fragt nach, ohne Ja nicht bestaetigt, nach Ja freigegeben, danach wieder Rueckfrage", async () => {
    const s = await setup();
    expect(await s.approval()).toEqual(REQUIRED);
    expect(await s.approval()).toEqual({ approve: false, reason: "not_confirmed" });
    s.advance(1500);
    await s.say("ja");
    expect(await s.approval()).toEqual({ approve: true });
    expect(await s.approval()).toEqual(REQUIRED);
  });

  it("andere Reihenfolge der Argumente ergibt denselben Schluessel", async () => {
    const s = await setup();
    expect(await s.approval({ name: "Milch", menge: 2, x: { b: 1, a: 2 } })).toEqual(REQUIRED);
    s.advance(2000);
    await s.say("ja");
    expect(await s.approval({ x: { a: 2, b: 1 }, menge: 2, name: "Milch" })).toEqual({ approve: true });
  });

  it("andere Argumente sind eine neue Freigabe", async () => {
    const s = await setup();
    await s.approval({ name: "Milch" });
    s.advance(2000);
    await s.say("ja");
    expect(await s.approval({ name: "Butter" })).toEqual(REQUIRED);
  });

  it("nach nein verworfen", async () => {
    const s = await setup();
    expect(await s.approval()).toEqual(REQUIRED);
    s.advance(2000);
    await s.say("nein");
    expect(await s.approval()).toEqual({ approve: false, reason: "not_confirmed" });
    await s.say("ja");
    expect(await s.approval()).toEqual(REQUIRED);
  });

  it("Proxy-, deaktivierter und unbekannter Server -> unknown_server", async () => {
    const s = await setup();
    for (const label of [`m${s.proxy.id}`, `m${s.off.id}`, "m999", "x"]) {
      expect(await s.approval({}, label)).toEqual({ approve: false, reason: "unknown_server" });
    }
  });
});
