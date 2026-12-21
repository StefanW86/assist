import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startMcpFixture } from "../../e2e/fixtures/mcp-server.ts";
import { createApp } from "../app.ts";
import type { Config } from "../config.ts";
import { createLiveClient } from "../live.ts";
import { openSettingsStore, type SettingsStore } from "../settings/store.ts";
import type { ServerData } from "../settings/validate.ts";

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

let fixture: Awaited<ReturnType<typeof startMcpFixture>>;
beforeAll(async () => {
  fixture = await startMcpFixture(0);
});
afterAll(() => fixture.close());

async function deadUrl(): Promise<string> {
  const probe = createServer();
  await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const { port } = probe.address() as AddressInfo;
  await new Promise((r) => probe.close(r));
  return `http://127.0.0.1:${port}/mcp`;
}

async function setup() {
  const settings: SettingsStore = openSettingsStore(join(mkdtempSync(join(tmpdir(), "assist-proxy-")), "assist.db"), config.settingsKey);
  const pantryData: ServerData = { name: "MyPantry", url: fixture.url, description: "Einkaufsliste", token: "e2e-token", mode: "proxy", confirm: "writes", enabled: true };
  const pantry = settings.createServer(pantryData);
  const sessions: any[] = [];
  const haCalls: string[] = [];
  let t = 0;
  const app = createApp({
    config,
    live: { create: async (session) => (sessions.push(session), { id: "live_1", sdp: "answer" }) },
    ha: {
      async callTool(name, args) {
        haCalls.push(name);
        if (name === "ha_get_state") return { entity_id: args.entity_id, state: "locked", attributes: { friendly_name: "Haustür" } };
        return { success: true };
      },
    },
    settings,
    now: () => t,
  });
  const login = await app.request("/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "geheim" }),
  });
  const cookie = login.headers.get("set-cookie")!.split(";")[0];
  const post = async (path: string, body: unknown) => {
    const r = await app.request(path, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) });
    return r.status === 204 ? null : (r.json() as Promise<any>);
  };
  const mcp = (name: string, args: unknown = {}) => post(`/api/mcp/tools/${encodeURIComponent(name)}`, args);
  const session = () => post("/api/session", { sdp: "offer" });
  const fns = (s: any) => s.delegation.responses.tools.flatMap((x: any) => (x.type === "namespace" ? x.tools : x.type === "function" ? [x] : []));
  return { settings, pantry, pantryData, sessions, haCalls, post, mcp, session, fns, advance: (ms: number) => (t += ms) };
}

describe("Proxy-Tools in der Session", () => {
  it("haengt die Tools des aktiven Proxy-Servers mit Schema an", async () => {
    const s = await setup();
    expect(await s.session()).toEqual({ sdp: "answer", id: "live_1", unreachable: [], limits: { idleS: s.settings.getLive().browserIdleS, maxS: 600 } });
    const p = `m${s.pantry.id}_`;
    const tools = s.fns(s.sessions[0]).filter((x: any) => x.name.startsWith(p));
    expect(tools.map((x: any) => x.name).sort()).toEqual([`${p}artikel_entfernen`, `${p}artikel_hinzufuegen`, `${p}liste_lesen`]);
    const add = tools.find((x: any) => x.name === `${p}artikel_hinzufuegen`);
    expect(add).toMatchObject({ type: "function", strict: false, description: "Artikel hinzufügen" });
    expect(add.parameters).toMatchObject({ type: "object", properties: { name: { type: "string" } }, required: ["name"] });
  });

  it("schickt Proxy-Tools nachladbar: ein Namespace je Server, darin defer_loading, dazu tool_search", async () => {
    const s = await setup();
    await s.session();
    const tools = s.sessions[0].delegation.responses.tools;
    expect(tools.filter((x: any) => x.type === "tool_search")).toEqual([{ type: "tool_search" }]);
    const spaces = tools.filter((x: any) => x.type === "namespace");
    expect(spaces).toHaveLength(1);
    expect(spaces[0]).toMatchObject({ name: `m${s.pantry.id}`, description: `${s.pantryData.name}: ${s.pantryData.description}` });
    expect(spaces[0].tools).toHaveLength(3);
    expect(spaces[0].tools.every((x: any) => x.defer_loading === true)).toBe(true);
    expect(tools.some((x: any) => x.type === "function" && x.name.startsWith(`m${s.pantry.id}_`))).toBe(false);
  });

  it("ohne Proxy-Tools kein tool_search und kein Namespace", async () => {
    const s = await setup();
    s.settings.updateServer(s.pantry.id, { ...s.pantryData, enabled: false });
    await s.session();
    const types = s.sessions[0].delegation.responses.tools.map((x: any) => x.type);
    expect(types).not.toContain("tool_search");
    expect(types).not.toContain("namespace");
  });

  it("ueberspringt einen nicht erreichbaren Server schnell", async () => {
    const s = await setup();
    const dead = s.settings.createServer({ ...s.pantryData, name: "Tot", url: await deadUrl() });
    const start = Date.now();
    const res = await s.session();
    expect(Date.now() - start).toBeLessThan(4000);
    expect(res.unreachable).toEqual(["Tot"]);
    const session = s.sessions[0];
    expect(s.fns(session).some((x: any) => x.name.startsWith(`m${dead.id}_`))).toBe(false);
    expect(s.fns(session).some((x: any) => x.name.startsWith(`m${s.pantry.id}_`))).toBe(true);
    expect(session.instructions).toContain("- MyPantry: Einkaufsliste");
    expect(session.instructions).not.toContain("- Tot:");
    expect(session.delegation.responses.instructions).not.toContain("- Tot:");
  });
});

describe("haengende MCP-Server", () => {
  it("bricht den Aufbau nach 3 s ab und baut beim naechsten Gespraech neu auf", async () => {
    const s = await setup();
    const sockets: Socket[] = [];
    const hanging = createServer((socket) => sockets.push(socket));
    await new Promise<void>((r) => hanging.listen(0, "127.0.0.1", r));
    const { port } = hanging.address() as AddressInfo;
    s.settings.updateServer(s.pantry.id, { ...s.pantryData, url: `http://127.0.0.1:${port}/mcp` });

    const start = Date.now();
    expect((await s.session()).unreachable).toEqual(["MyPantry"]);
    const took = Date.now() - start;
    expect(took).toBeGreaterThanOrEqual(2900);
    expect(took).toBeLessThan(4500);

    // gleicher Port antwortet jetzt; die haengende Verbindung bleibt offen
    hanging.close(); // wartet auf offene Sockets, daher nicht abwarten
    await new Promise((r) => setImmediate(r));
    const revived = await startMcpFixture(port);
    try {
      expect((await s.session()).unreachable).toEqual([]);
    } finally {
      sockets.forEach((x) => x.destroy());
      await revived.close();
    }
  }, 15000);

  it("callTool bricht nach 15 s mit error ab", async () => {
    const s = await setup();
    const rpc = (res: import("node:http").ServerResponse, id: unknown, result: unknown) =>
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
    const slow = createHttpServer((req, res) => {
      let body = "";
      req.on("data", (d) => (body += d));
      req.on("end", () => {
        const m = JSON.parse(body || "{}");
        if (m.method === "initialize") return rpc(res, m.id, { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "slow", version: "1" } });
        if (m.method === "tools/list") return rpc(res, m.id, { tools: [{ name: "langsam", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }] });
        if (m.method === "tools/call") return; // antwortet nie
        res.writeHead(202).end();
      });
    });
    await new Promise<void>((r) => slow.listen(0, "127.0.0.1", r));
    const { port } = slow.address() as AddressInfo;
    s.settings.updateServer(s.pantry.id, { ...s.pantryData, url: `http://127.0.0.1:${port}/mcp` });
    try {
      await s.session();
      const start = Date.now();
      const res = await s.mcp(`m${s.pantry.id}_langsam`);
      expect(res).toEqual({ error: expect.any(String) });
      expect(Date.now() - start).toBeGreaterThanOrEqual(14900);
      expect(Date.now() - start).toBeLessThan(16500);
    } finally {
      slow.closeAllConnections();
      await new Promise((r) => slow.close(r));
    }
  }, 25000);
});

/** Minimaler MCP-Server mit festen Tools; tools/call liefert `callResult`. */
async function startStubServer(tools: unknown[], callResult: unknown = { content: [{ type: "text", text: "ok" }] }) {
  const rpc = (res: import("node:http").ServerResponse, id: unknown, result: unknown) =>
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  const http = createHttpServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const m = JSON.parse(body || "{}");
      if (m.method === "initialize") return rpc(res, m.id, { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stub", version: "1" } });
      if (m.method === "tools/list") return rpc(res, m.id, { tools });
      if (m.method === "tools/call") return rpc(res, m.id, callResult);
      res.writeHead(202).end();
    });
  });
  await new Promise<void>((r) => http.listen(0, "127.0.0.1", r));
  const { port } = http.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    close: async () => (http.closeAllConnections(), new Promise((r) => http.close(r))),
  };
}

describe("Tool-Namen", () => {
  it("laesst Tools mit ungueltigem oder zu langem Namen aus", async () => {
    const s = await setup();
    const id = s.pantry.id;
    const longName = "x".repeat(64 - `m${id}_`.length);
    const stub = await startStubServer(
      ["gut_1-a", "mit punkt.x", "umlaut\u00e4", longName, `x${longName}`].map((name) => ({ name, inputSchema: { type: "object" } })),
    );
    s.settings.updateServer(id, { ...s.pantryData, url: stub.url, token: undefined });
    try {
      await s.session();
      const p = `m${id}_`;
      expect(s.fns(s.sessions[0]).map((x: any) => x.name).filter((n: string) => n.startsWith(p)).sort()).toEqual([`${p}${longName}`, `${p}gut_1-a`].sort());
    } finally {
      await stub.close();
    }
  });
});

describe("Tool-Fehler ohne Text", () => {
  it("meldet tool_error statt ha_error", async () => {
    const s = await setup();
    const stub = await startStubServer([{ name: "kaputt", inputSchema: { type: "object" }, annotations: { readOnlyHint: true } }], { isError: true, content: [] });
    s.settings.updateServer(s.pantry.id, { ...s.pantryData, url: stub.url, token: undefined });
    try {
      await s.session();
      expect(await s.mcp(`m${s.pantry.id}_kaputt`)).toEqual({ error: "tool_error" });
    } finally {
      await stub.close();
    }
  });
});

describe("POST /api/mcp/tools/:name", () => {
  it("liste_lesen liefert done mit Ergebnis", async () => {
    const s = await setup();
    const res = await s.mcp(`m${s.pantry.id}_liste_lesen`);
    expect(res.status).toBe("done");
    expect(JSON.stringify(res.result)).toContain("Milch");
  });

  it("schreibendes Tool bei writes braucht ein frisches Ja", async () => {
    const s = await setup();
    const before = fixture.calls.filter((c) => c === "artikel_hinzufuegen").length;
    const res = await s.mcp(`m${s.pantry.id}_artikel_hinzufuegen`, { name: "Milch" });
    expect(res).toEqual({ status: "confirmation_required", action_id: expect.any(String), description: "MyPantry: artikel_hinzufuegen" });
    expect(await s.post("/api/tools/confirm_action", { action_id: res.action_id })).toEqual({ error: "not_confirmed" });
    s.advance(1500);
    await s.post("/api/transcript", { text: "ja" });
    expect(await s.post("/api/tools/confirm_action", { action_id: res.action_id })).toEqual({ status: "done" });
    expect(fixture.calls.filter((c) => c === "artikel_hinzufuegen").length).toBe(before + 1);
  });

  it("never fuehrt sofort aus, always fragt auch beim Lesen", async () => {
    const s = await setup();
    s.settings.updateServer(s.pantry.id, { ...s.pantryData, token: undefined, confirm: "never" });
    expect(await s.mcp(`m${s.pantry.id}_artikel_hinzufuegen`, { name: "Brot" })).toEqual({ status: "done", result: "Brot hinzugefügt" });
    s.settings.updateServer(s.pantry.id, { ...s.pantryData, token: undefined, confirm: "always" });
    expect((await s.mcp(`m${s.pantry.id}_liste_lesen`)).status).toBe("confirmation_required");
  });

  it("unbekannt, deaktiviert, direkt und fehlender Server -> unknown_tool", async () => {
    const s = await setup();
    const off = s.settings.createServer({ ...s.pantryData, name: "Aus", enabled: false });
    const direct = s.settings.createServer({ ...s.pantryData, name: "Direkt", mode: "direct" });
    for (const name of [`m${s.pantry.id}_gibts_nicht`, `m${off.id}_liste_lesen`, `m${direct.id}_liste_lesen`, "m999_x"]) {
      expect(await s.mcp(name)).toEqual({ error: "unknown_tool" });
    }
  });

  it("HA-Bestaetigung funktioniert weiter", async () => {
    const s = await setup();
    const res = await s.post("/api/tools/ha_call_service", { domain: "lock", service: "unlock", entity_id: "lock.haustuer" });
    expect(res.status).toBe("confirmation_required");
    s.advance(1500);
    await s.post("/api/transcript", { text: "Ja" });
    expect(await s.post("/api/tools/confirm_action", { action_id: res.action_id })).toEqual({ status: "done" });
    expect(s.haCalls).toContain("ha_call_service");
  });
});

const envKey = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")).OPENAI_API_KEY : undefined;
if (!envKey) console.info("OPENAI_API_KEY fehlt in .env: Test gegen den echten LiveClient übersprungen");

describe.skipIf(!envKey)("echter LiveClient", () => {
  it("akzeptiert die Session mit MCP-Function-Tools", async () => {
    const s = await setup();
    await s.session();
    const err = await createLiveClient(envKey!)
      .create(s.sessions[0], "v=0")
      .then(() => null, (e: unknown) => (e instanceof Error ? e.message : String(e)));
    expect(err ?? "").not.toMatch(/schema|parameters|tools/i);
  });
});
