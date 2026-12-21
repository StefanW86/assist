import { describe, expect, it } from "vitest";
import { createApp } from "../app.ts";
import { ConfirmationStore } from "./guard.ts";
import { haTools } from "./routes.ts";
import type { Config } from "../config.ts";
import type { McpClient } from "../mcp/client.ts";

const base: Config = {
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

const STATES: Record<string, unknown> = {
  "light.wohnzimmer": { entity_id: "light.wohnzimmer", state: "off", attributes: { friendly_name: "Wohnzimmer" } },
  "light.kueche": { entity_id: "light.kueche", state: "off", attributes: {} },
  // ha-mcp may wrap single-entity results in { data }
  "lock.haustuer": { data: { entity_id: "lock.haustuer", state: "locked", attributes: { friendly_name: "Haustür" } } },
  "cover.garage": { entity_id: "cover.garage", state: "closed", attributes: { device_class: "garage" } },
};

function fakeHa(opts: { throws?: boolean } = {}) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const ha: Pick<McpClient, "callTool"> = {
    async callTool(name, args) {
      calls.push({ name, args });
      if (opts.throws) throw new Error("ha down");
      if (name === "ha_get_state") return STATES[args.entity_id as string] ?? null;
      if (name === "ha_search")
        return { entities: [{ entity_id: "light.wohnzimmer" }, { entity_id: "light.kueche" }], scripts: [] };
      if (name === "ha_call_service") return { success: true };
      throw new Error("unexpected tool");
    },
  };
  const services = () => calls.filter((c) => c.name === "ha_call_service");
  return { ha, calls, services };
}

async function setup(cfg: Partial<Config> = {}, opts: { throws?: boolean } = {}) {
  const f = fakeHa(opts);
  let t = 0;
  const app = createApp({ config: { ...base, ...cfg }, live: undefined as never, ha: f.ha, settings: undefined as never, now: () => t });
  const res = await app.request("/api/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ password: "geheim" }),
  });
  const cookie = res.headers.get("set-cookie")!.split(";")[0];
  const post = (path: string, body: unknown, withCookie = true) =>
    app.request(path, {
      method: "POST",
      headers: { "content-type": "application/json", ...(withCookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });
  const tool = async (name: string, body: unknown) => {
    const r = await post(`/api/tools/${name}`, body);
    expect(r.status).toBe(200);
    return r.json() as Promise<any>;
  };
  return { ...f, post, tool, advance: (ms: number) => (t += ms) };
}

describe("HA tool endpoints", () => {
  it("ohne Cookie -> 401", async () => {
    const s = await setup();
    expect((await s.post("/api/tools/ha_get_state", { entity_id: "light.wohnzimmer" }, false)).status).toBe(401);
    expect((await s.post("/api/transcript", { text: "Ja" }, false)).status).toBe(401);
    expect(s.calls).toEqual([]);
  });

  it("ha_call_service auf Licht wird direkt ausgefuehrt, nur erlaubte Argumente", async () => {
    const s = await setup();
    const r = await s.tool("ha_call_service", {
      domain: "light",
      service: "turn_on",
      entity_id: "light.wohnzimmer",
      data: { brightness: 100 },
      ws_command: { type: "evil" },
      return_response: true,
    });
    expect(r).toEqual({ status: "done", result: { success: true } });
    expect(s.services()).toEqual([
      {
        name: "ha_call_service",
        args: { domain: "light", service: "turn_on", entity_id: "light.wohnzimmer", data: { brightness: 100 } },
      },
    ]);
  });

  it("Schloss braucht Bestaetigung: erst nach 'Ja' genau ein Aufruf", async () => {
    const s = await setup();
    const r = await s.tool("ha_call_service", { domain: "lock", service: "unlock", entity_id: "lock.haustuer" });
    expect(r.status).toBe("confirmation_required");
    expect(typeof r.action_id).toBe("string");
    expect(r.description).toContain("Haustür");
    expect(s.services()).toEqual([]);

    s.advance(1500);
    expect((await s.post("/api/transcript", { text: "Ja" })).status).toBe(204);
    expect(await s.tool("confirm_action", { action_id: r.action_id })).toEqual({ status: "done" });
    expect(s.services()).toEqual([
      { name: "ha_call_service", args: { domain: "lock", service: "unlock", entity_id: "lock.haustuer" } },
    ]);
    // replay is refused
    expect(await s.tool("confirm_action", { action_id: r.action_id })).toEqual({ error: "unknown" });
    expect(s.services().length).toBe(1);
  });

  it("Garagentor (device_class garage) und HA_CONFIRM_ENTITIES brauchen Bestaetigung", async () => {
    const s = await setup({ haConfirmEntities: ["light.kueche"] });
    for (const [domain, entity_id] of [["cover", "cover.garage"], ["light", "light.kueche"]]) {
      const r = await s.tool("ha_call_service", { domain, service: "turn_on", entity_id });
      expect(r.status).toBe("confirmation_required");
    }
    expect(s.services()).toEqual([]);
  });

  it("confirm_action ohne 'Ja' -> not_confirmed, kein Aufruf", async () => {
    const s = await setup();
    const r = await s.tool("ha_call_service", { domain: "lock", service: "unlock", entity_id: "lock.haustuer" });
    expect(await s.tool("confirm_action", { action_id: r.action_id })).toEqual({ error: "not_confirmed" });
    expect(await s.tool("confirm_action", { action_id: "nope" })).toEqual({ error: "unknown" });
    s.advance(61_000);
    await s.post("/api/transcript", { text: "Ja" });
    expect(await s.tool("confirm_action", { action_id: r.action_id })).toEqual({ error: "expired" });
    expect(s.services()).toEqual([]);
  });

  it("Allowlist: verbotene Entitaet wird nicht geschaltet, Suche gefiltert", async () => {
    const s = await setup({ haEntityAllowlist: ["light.wohnzimmer"] });
    const r = await s.tool("ha_call_service", { domain: "light", service: "turn_on", entity_id: "light.kueche" });
    expect(r.error).toBeTruthy();
    expect(await s.tool("ha_get_state", { entity_id: "light.kueche" })).toHaveProperty("error");
    expect(s.services()).toEqual([]);

    expect(await s.tool("ha_search", { query: "licht" })).toEqual([{ entity_id: "light.wohnzimmer" }]);
    expect(s.calls.find((c) => c.name === "ha_search")!.args).toEqual({
      query: "licht",
      limit: 50,
      result_fields: ["entity_id", "friendly_name", "domain", "state", "area"],
      fields: ["entities"],
      config_time_budget: 0.001,
    });
  });

  it("ha_search: query bzw. domain werden geprueft", async () => {
    const s = await setup();
    expect(await s.tool("ha_search", {})).toEqual({ error: "invalid_query" });
    expect(await s.tool("ha_search", { domain: 5 })).toEqual({ error: "invalid_domain" });
    expect(s.calls).toEqual([]);
  });

  it("ha_search ohne Allowlist liefert alle Entitaeten, ha_get_state entpackt .data", async () => {
    const s = await setup();
    expect((await s.tool("ha_search", { query: "x" })).length).toBe(2);
    expect(await s.tool("ha_get_state", { entity_id: "lock.haustuer" })).toMatchObject({ state: "locked" });
    expect(s.calls.find((c) => c.name === "ha_get_state")!.args).toEqual({ entity_id: "lock.haustuer" });
  });

  it("nur eine Entitaet pro Aufruf", async () => {
    const s = await setup();
    for (const entity_id of ["light.wohnzimmer,lock.haustuer", "light.wohnzimmer lock.haustuer", ["lock.haustuer"]]) {
      const r = await s.tool("ha_call_service", { domain: "light", service: "turn_on", entity_id });
      expect(r).toEqual({ error: "single_entity_only" });
      expect(await s.tool("ha_get_state", { entity_id })).toEqual({ error: "single_entity_only" });
    }
    expect(s.calls).toEqual([]);
  });

  it("Ziel-Schluessel in data werden abgelehnt", async () => {
    const s = await setup();
    for (const key of ["entity_id", "device_id", "area_id", "floor_id", "label_id", "target", "entities"]) {
      const r = await s.tool("ha_call_service", {
        domain: "light",
        service: "turn_on",
        entity_id: "light.wohnzimmer",
        data: { [key]: "lock.haustuer" },
      });
      expect(r).toEqual({ error: "targeting_in_data_not_allowed" });
    }
    expect(s.services()).toEqual([]);
  });

  it("Service-Domain muss zur Entitaet passen (z.B. kein script.* auf ein Licht)", async () => {
    const s = await setup();
    const r = await s.tool("ha_call_service", { domain: "script", service: "tuer_auf", entity_id: "light.wohnzimmer" });
    expect(r).toEqual({ error: "domain_mismatch" });
    const ok = await s.tool("ha_call_service", { domain: "homeassistant", service: "turn_off", entity_id: "light.wohnzimmer" });
    expect(ok.status).toBe("done");
    expect(s.services().length).toBe(1);
  });

  it("homeassistant.* nur turn_on/turn_off/toggle, update.* nie", async () => {
    const s = await setup();
    for (const [domain, service, entity_id] of [
      ["homeassistant", "stop", "light.wohnzimmer"],
      ["homeassistant", "restart", "light.wohnzimmer"],
      ["update", "install", "update.ha_core"],
    ]) {
      expect(await s.tool("ha_call_service", { domain, service, entity_id })).toEqual({ error: "service_not_allowed" });
    }
    expect(s.calls).toEqual([]);
    expect((await s.tool("ha_call_service", { domain: "homeassistant", service: "turn_on", entity_id: "light.wohnzimmer" })).status).toBe("done");
  });

  it("zu grosser Body -> 413, auch beim Login", async () => {
    const s = await setup();
    const big = "x".repeat(70 * 1024);
    expect((await s.post("/api/login", { password: big }, false)).status).toBe(413);
    expect((await s.post("/api/tools/ha_search", { query: big })).status).toBe(413);
    expect(s.calls).toEqual([]);
  });

  it("neue /api-Routen sind ohne Cookie gesperrt", async () => {
    const s = await setup();
    expect((await s.post("/api/irgendwas", {}, false)).status).toBe(401);
  });

  it("unbekannter Zustand -> Fehler, kein Service-Aufruf", async () => {
    const s = await setup();
    const r = await s.tool("ha_call_service", { domain: "light", service: "turn_on", entity_id: "light.gibtsnicht" });
    expect(r.error).toBeTruthy();
    expect(s.services()).toEqual([]);
  });

  it("Fake wirft -> 200 mit error", async () => {
    const s = await setup({}, { throws: true });
    expect(await s.tool("ha_get_state", { entity_id: "light.wohnzimmer" })).toEqual({ error: "ha down" });
    expect(await s.tool("ha_search", { query: "x" })).toEqual({ error: "ha down" });
    expect((await s.tool("ha_call_service", { domain: "light", service: "turn_on", entity_id: "light.wohnzimmer" })).error).toBe(
      "ha down",
    );
  });

  it("unbekanntes Tool und kaputter Body", async () => {
    const s = await setup();
    expect(await s.tool("ha_restart", {})).toEqual({ error: "unknown_tool" });
    expect(await s.tool("ha_get_state", {})).toHaveProperty("error");
    expect(await s.tool("ha_call_service", { domain: "light", service: "turn_on", entity_id: "light.wohnzimmer", data: "x" })).toHaveProperty("error");
    expect(s.calls).toEqual([]);
  });
});

describe("ha_search mit domain (Zwischenspeicher)", () => {
  type Ent = { entity_id: string; friendly_name: string; domain: string; area: string };
  const ent = (id: string, name: string): Ent => ({ entity_id: id, friendly_name: name, domain: id.split(".")[0], area: "A" });
  const LIST = { list: [ent("light.kueche_decke", "Küche Decke"), ent("light.flur", "Flur")], more: false, states: {} as Record<string, string>, failList: false, failStates: false, listRes: undefined as { v: unknown } | undefined, statesRes: undefined as { v: unknown } | undefined };

  function setupCache(over: Partial<typeof LIST> = {}, allow: string[] | null = null) {
    const st = { ...LIST, states: { "light.kueche_decke": "off", "light.flur": "on" }, ...over };
    const calls: { name: string; args: Record<string, any> }[] = [];
    let t = 0;
    const ha: Pick<McpClient, "callTool"> = {
      async callTool(name, args) {
        calls.push({ name, args });
        if (name === "ha_get_state") {
          if (st.failStates) throw new Error("states down");
          if (st.statesRes) return st.statesRes.v;
          const ids = args.entity_id as string[];
          return { data: { states: Object.fromEntries(ids.filter((i) => i in st.states).map((i) => [i, { state: st.states[i] }])), errors: ids.filter((i) => !(i in st.states)).map((entity_id) => ({ entity_id, error: "nf" })) } };
        }
        if (args.query !== undefined) return { entities: [{ entity_id: "light.spuele", state: "on" }] };
        if (st.failList) throw new Error("list down");
        if (st.listRes && args.limit === 200) return st.listRes.v;
        return { entities: st.list, entity_has_more: st.more };
      },
    };
    const tools = haTools(ha, { ...base, haEntityAllowlist: allow }, new ConfirmationStore(() => t), () => t);
    return { st, calls, tools, advance: (ms: number) => (t += ms), lists: () => calls.filter((c) => c.name === "ha_search"), states: () => calls.filter((c) => c.name === "ha_get_state") };
  }

  it("Liste 10 min im Speicher, Zustaende immer frisch", async () => {
    const s = setupCache();
    const a = (await s.tools.ha_search({ domain: "light" })) as any[];
    expect(a).toEqual([
      { entity_id: "light.kueche_decke", friendly_name: "Küche Decke", domain: "light", state: "off", area: "A" },
      { entity_id: "light.flur", friendly_name: "Flur", domain: "light", state: "on", area: "A" },
    ]);
    expect(s.lists()[0].args).toEqual({ domain_filter: "light", limit: 200, result_fields: ["entity_id", "friendly_name", "domain", "area"], fields: ["entities", "entity_has_more"], config_time_budget: 0.001 });
    expect(s.states()[0].args).toEqual({ entity_id: ["light.kueche_decke", "light.flur"], fields: ["state"] });
    s.st.states["light.flur"] = "off";
    s.advance(600_000);
    const b = (await s.tools.ha_search({ domain: "light" })) as any[];
    expect(b[1].state).toBe("off");
    expect([s.lists().length, s.states().length]).toEqual([1, 2]);
    s.advance(1001);
    await s.tools.ha_search({ domain: "light" });
    expect(s.lists().length).toBe(2);
  });

  it("query trifft Name oder ID ohne Gross-/Kleinschreibung, ohne Aufruf mit query", async () => {
    const s = setupCache();
    expect(((await s.tools.ha_search({ domain: "light", query: "küche" })) as any[]).map((e) => e.entity_id)).toEqual(["light.kueche_decke"]);
    expect(((await s.tools.ha_search({ domain: "light", query: "KUECHE_DECKE" })) as any[]).map((e) => e.state)).toEqual(["off"]);
    expect(s.lists().every((c) => c.args.query === undefined)).toBe(true);
  });

  it("query ohne Treffer: Aufruf an ha-mcp wie bisher", async () => {
    const s = setupCache();
    expect(await s.tools.ha_search({ domain: "light", query: "spüle" })).toEqual([{ entity_id: "light.spuele", state: "on" }]);
    expect(s.lists()[1].args).toMatchObject({ query: "spüle", domain_filter: "light", limit: 50, fields: ["entities"] });
  });

  it("ohne domain unveraendert", async () => {
    const s = setupCache();
    await s.tools.ha_search({ query: "x" });
    expect(s.calls.length).toBe(1);
    expect(s.calls[0].args).toEqual({ query: "x", limit: 50, result_fields: ["entity_id", "friendly_name", "domain", "state", "area"], fields: ["entities"], config_time_budget: 0.001 });
  });

  it("entity_has_more: nicht gespeichert, Ergebnis wie bisher", async () => {
    const s = setupCache({ more: true });
    await s.tools.ha_search({ domain: "light" });
    await s.tools.ha_search({ domain: "light" });
    expect(s.lists().length).toBe(4);
    expect(s.lists()[1].args).toMatchObject({ domain_filter: "light", limit: 50 });
    expect(s.states()).toEqual([]);
  });

  it("Allowlist: nur erlaubte Entitaet und ihre ID im Zustands-Aufruf", async () => {
    const s = setupCache({}, ["light.flur"]);
    expect(((await s.tools.ha_search({ domain: "light" })) as any[]).map((e) => e.entity_id)).toEqual(["light.flur"]);
    expect(s.states()[0].args.entity_id).toEqual(["light.flur"]);
  });

  it("60 Entitaeten: 50 IDs, 50 Eintraege", async () => {
    const list = Array.from({ length: 60 }, (_, i) => ent(`light.l${i}`, `L${i}`));
    const s = setupCache({ list, states: Object.fromEntries(list.map((e) => [e.entity_id, "on"])) });
    expect(((await s.tools.ha_search({ domain: "light" })) as any[]).length).toBe(50);
    expect(s.states()[0].args.entity_id.length).toBe(50);
  });

  it("Fehler: Zustaende werfen -> wirft; Liste wirft -> wirft, naechster Aufruf neu", async () => {
    const a = setupCache({ failStates: true });
    await expect(a.tools.ha_search({ domain: "light" })).rejects.toThrow("states down");
    const b = setupCache({ failList: true });
    await expect(b.tools.ha_search({ domain: "light" })).rejects.toThrow("list down");
    b.st.failList = false;
    expect(((await b.tools.ha_search({ domain: "light" })) as any[]).length).toBe(2);
    expect(b.lists().length).toBe(2);
  });

  it("fehlende ID in states: entfaellt, Liste wird neu geladen", async () => {
    const s = setupCache({ states: { "light.flur": "on" } });
    expect(((await s.tools.ha_search({ domain: "light" })) as any[]).map((e) => e.entity_id)).toEqual(["light.flur"]);
    await s.tools.ha_search({ domain: "light" });
    expect(s.lists().length).toBe(2);
  });

  it.each([["null", null], ["Objekt ohne entities", { error: "x" }], ["Text", "oops"]])("fehlerhafte Listen-Antwort (%s): nicht gespeichert, alter Weg", async (_n, v) => {
    const s = setupCache({ listRes: { v } });
    const r = (await s.tools.ha_search({ domain: "light" })) as any[];
    expect(r.map((e) => e.entity_id)).toEqual(["light.kueche_decke", "light.flur"]);
    expect(s.lists().map((c) => c.args.limit)).toEqual([200, 50]);
    await s.tools.ha_search({ domain: "light" });
    expect(s.lists().map((c) => c.args.limit)).toEqual([200, 50, 200, 50]);
  });

  it("leeres entities-Array wird gespeichert", async () => {
    const s = setupCache({ listRes: { v: { entities: [] } } });
    expect(await s.tools.ha_search({ domain: "light" })).toEqual([]);
    expect(await s.tools.ha_search({ domain: "light" })).toEqual([]);
    expect(s.lists().length).toBe(1);
  });

  it("Zustandsantwort ohne data.states: wirft, Liste wird neu geladen", async () => {
    const s = setupCache({ statesRes: { v: { data: {} } } });
    await expect(s.tools.ha_search({ domain: "light" })).rejects.toThrow();
    s.st.statesRes = undefined;
    expect(((await s.tools.ha_search({ domain: "light" })) as any[]).length).toBe(2);
    expect(s.lists().length).toBe(2);
  });
});
