import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import type { Config } from "./config.ts";
import { ConfirmationStore } from "./ha/guard.ts";
import { openSettingsStore } from "./settings/store.ts";
import { createRadio } from "./radio/radio.ts";
import { openScheduleStore } from "./schedule/store.ts";
import { toolsEnv } from "./testing/toolsEnv.ts";
import { createTools } from "./tools.ts";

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
  dataDir: "./data",
  liveWsUrl: "wss://live.test/sessions", liveWarm: false,
};

function setup() {
  const settings = openSettingsStore(":memory:", config.settingsKey);
  const direct = settings.createServer({ name: "MyPantry", url: "https://x.example/mcp", description: "", confirm: "writes", enabled: true, mode: "direct" });
  const services: unknown[] = [];
  const ha = {
    async callTool(name: string, args: Record<string, unknown>) {
      if (name === "ha_get_state") return { entity_id: "lock.haustuer", state: "locked", attributes: { friendly_name: "Haustür" } };
      services.push(args);
      return { success: true };
    },
  };
  let t = 0;
  const tools = createTools({ ha, config, settings, store: new ConfirmationStore(() => t), schedule: openScheduleStore(":memory:", () => t), radio: createRadio({ ha, settings }) });
  return { tools, services, direct, advance: (ms: number) => void (t += ms) };
}

const unlock = { domain: "lock", service: "unlock", entity_id: "lock.haustuer" };

describe("createTools", () => {
  it("führt ein Schloss erst nach Ja aus", async () => {
    const { tools, services, advance } = setup();
    const res = (await tools.callTool("ha_call_service", unlock)) as { status: string; action_id: string };
    expect(res.status).toBe("confirmation_required");
    advance(1600);
    tools.addUtterance("ja");
    expect(await tools.callTool("confirm_action", { action_id: res.action_id })).toEqual({ status: "done" });
    expect(services).toHaveLength(1);
  });

  it("verweigert nach Nein", async () => {
    const { tools, services, advance } = setup();
    const res = (await tools.callTool("ha_call_service", unlock)) as { action_id: string };
    advance(1600);
    tools.addUtterance("nein");
    expect(await tools.callTool("confirm_action", { action_id: res.action_id })).toEqual({ error: "not_confirmed" });
    expect(services).toHaveLength(0);
  });

  it("kennt keine fremden Namen", async () => {
    const { tools } = setup();
    expect(await tools.callTool("../transcript", {})).toEqual({ error: "unknown_tool" });
    expect(await tools.callTool("m999_x", {})).toEqual({ error: "unknown_tool" });
  });

  it("wandelt Ausnahmen in error", async () => {
    const { tools } = setup();
    expect(await tools.callTool("ha_get_state", {})).toEqual({ error: "invalid_entity_id" });
  });

  it("gibt Direkt-Server erst nach Ja frei", async () => {
    const { tools, direct, advance } = setup();
    const req = { server_label: `m${direct.id}`, name: "add", arguments: "{}" };
    const first = tools.approve(req);
    expect(first.approve).toBe(false);
    expect(first.reason).toMatch(/^confirmation_required/);
    advance(1600);
    tools.addUtterance("ja");
    expect(tools.approve(req)).toEqual({ approve: true });
    expect(tools.approve({ ...req, server_label: "m999" })).toEqual({ approve: false, reason: "unknown_server" });
  });
});

describe("Schutz der Routen", () => {
  it("verlangt Login für alle Werkzeug-Routen", async () => {
    const app = createApp({ config, live: undefined as never, ha: { callTool: async () => null }, settings: openSettingsStore(":memory:", config.settingsKey) });
    for (const path of ["/api/tools/ha_search", "/api/mcp/tools/m1_x", "/api/mcp/approval", "/api/transcript"]) {
      const res = await app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
      expect(res.status, path).toBe(401);
    }
  });
});

describe("Browser-Route für Timer", () => {
  const envs: ReturnType<typeof toolsEnv>[] = [];
  afterEach(() => envs.splice(0).forEach((e) => e.close()));

  it("legt den Timer am einzigen Gerät an; ohne Login 401", async () => {
    const env = toolsEnv({ devices: ["Küche"] });
    envs.push(env);
    const app = createApp({ config, live: undefined as never, ha: { callTool: async () => null }, settings: env.settings, tools: env.tools });
    const post = (headers: Record<string, string>, path: string, body: object) => app.request(path, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
    expect((await post({}, "/api/tools/timer_set", { duration_s: 60 })).status).toBe(401);
    const login = await post({}, "/api/login", { password: "geheim" });
    const res = await post({ cookie: login.headers.get("set-cookie")!.split(";")[0] }, "/api/tools/timer_set", { duration_s: 60 });
    expect(((await res.json()) as { entry: { device: string } }).entry.device).toBe("Küche");
    expect(env.schedule.list()).toHaveLength(1);
  });
});
