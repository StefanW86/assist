import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.ts";
import type { Config } from "./config.ts";
import { buildSessionConfig, createLiveClient, type LiveClient, sessionFromSettings } from "./live.ts";
import { BACKEND_PROMPT, voicePrompt } from "./prompt.ts";
import { openSettingsStore, type SettingsStore } from "./settings/store.ts";

const config: Config = {
  openaiApiKey: "sk-SECRETKEY",
  appPassword: "geheim",
  sessionSecret: "s3cret",
  haMcpUrl: "http://ha",
  haToken: "HATOKEN123",
  haConfirmEntities: [],
  haEntityAllowlist: null,
  liveBackendModel: "backend-model-x",
  port: 8080,
  settingsKey: "ab".repeat(32),
  dataDir: "./data", liveWsUrl: "wss://live.test/sessions", liveWarm: false,
};

const NOW = Date.parse("2026-12-13T17:20:00Z");
const NOW_LINE = "Jetzt ist Sonntag, der 13.12.2026, 18:20 Uhr (Europe/Berlin).";

describe("buildSessionConfig", () => {
  const s = buildSessionConfig({ backendModel: "gpt-6-sol", backendEffort: "none", model: "gpt-live-1.1", promptAddition: "", servers: [] }) as any;

  it("nutzt das übergebene Modell mit Responses-Delegation und dem übergebenen Backend-Modell", () => {
    expect(s.model).toBe("gpt-live-1.1");
    expect(typeof s.instructions).toBe("string");
    expect(s.delegation.type).toBe("responses");
    expect(s.delegation.responses.model).toBe("gpt-6-sol");
    expect(s.delegation.responses.instructions).toContain("confirm_action");
  });

  it("enthaelt web_search, die vier HA-Tools und die Timer-, Wecker-, Radio- und Lautstärke-Tools", () => {
    const tools = s.delegation.responses.tools;
    expect(tools).toContainEqual({ type: "web_search" });
    const names = tools.filter((t: any) => t.type === "function").map((t: any) => t.name);
    expect(names.sort()).toEqual(
      ["alarm_set", "confirm_action", "device_volume", "ha_call_service", "ha_get_state", "ha_search", "radio_play", "radio_status", "radio_stop", "schedule_delete", "schedule_list", "schedule_update", "timer_set"],
    );
  });

  it("nennt Datum, Wochentag und Uhrzeit in Berlin vom Sitzungsbeginn", () => {
    const t = buildSessionConfig({ backendModel: "m", backendEffort: "low", model: "x", promptAddition: "", servers: [], now: NOW }) as any;
    expect(t.delegation.responses.instructions).toContain(NOW_LINE);
  });

  it("setzt strict: false auf allen Function-Tools", () => {
    const fns = s.delegation.responses.tools.filter((t: any) => t.type === "function");
    expect(fns).toHaveLength(13);
    for (const t of fns) expect(t.strict).toBe(false);
  });

  it("enthaelt keine Geheimnisse", () => {
    const json = JSON.stringify(s);
    for (const secret of ["sk-SECRETKEY", "HATOKEN123", "geheim", "s3cret"]) expect(json).not.toContain(secret);
  });
});

describe("buildSessionConfig mit Zusatz und Diensten", () => {
  const pantry = { name: "MyPantry", description: "Einkaufslisten, Vorrat, Rezepte" };

  it("ohne Zusatz und Server sind die Prompts unveraendert", () => {
    const s = buildSessionConfig({ backendModel: "gpt-6-sol", backendEffort: "low", model: "gpt-live-1", promptAddition: "  ", servers: [], now: NOW }) as any;
    expect(s.instructions).toBe(voicePrompt("gpt-live-1"));
    expect(s.delegation.responses.instructions).toBe(`${NOW_LINE}\n\n${BACKEND_PROMPT}`);
  });

  it("haengt den getrimmten Zusatz ans Ende beider Prompts", () => {
    const s = buildSessionConfig({ backendModel: "gpt-6-sol", backendEffort: "low", model: "gpt-live-1", promptAddition: " Ich heiße Stefan.\n", servers: [], now: NOW }) as any;
    expect(s.instructions).toBe(`${voicePrompt("gpt-live-1")}\n\n# Hinweise des Nutzers\nIch heiße Stefan.`);
    expect(s.delegation.responses.instructions).toBe(`${NOW_LINE}\n\n${BACKEND_PROMPT}\n\n# Hinweise des Nutzers\nIch heiße Stefan.`);
  });

  it("listet Dienste vor den Hinweisen des Nutzers", () => {
    const s = buildSessionConfig({ backendModel: "gpt-6-sol", backendEffort: "low", model: "gpt-live-1", promptAddition: "Hallo", servers: [pantry] }) as any;
    for (const text of [s.instructions, s.delegation.responses.instructions]) {
      expect(text).toContain("# Weitere Dienste\n- MyPantry: Einkaufslisten, Vorrat, Rezepte");
      expect(text.indexOf("# Weitere Dienste")).toBeLessThan(text.indexOf("# Hinweise des Nutzers"));
    }
    expect(s.instructions).toContain("Delegiere an das Backend, wenn der Nutzer etwas aus diesen Diensten wissen oder ändern möchte.");
    expect(s.delegation.responses.instructions).toContain('Antwortet ein Werkzeug mit status "confirmation_required"');
  });

  it("hält das Backend davon ab, Inhalte der Dienste in Home Assistant zu suchen", () => {
    const s = buildSessionConfig({ backendModel: "gpt-6-sol", backendEffort: "low", model: "gpt-live-1", promptAddition: "", servers: [pantry] }) as any;
    expect(s.delegation.responses.instructions).toContain("Nur für Geräte und Zustände im Haus");
    expect(s.delegation.responses.instructions).toContain("nutze direkt dessen Werkzeuge und suche nicht mit ha_search");
  });
});

describe("buildSessionConfig mit Sprach-Zusatz", () => {
  it("hängt den Zusatz nur an den Sprach-Prompt, vor Diensten und Hinweisen", () => {
    const s = buildSessionConfig({ backendModel: "gpt-6-sol", backendEffort: "low", model: "gpt-live-1", promptAddition: "Hallo", servers: [], voiceHint: "Kurz antworten." }) as any;
    expect(s.instructions).toBe(`${voicePrompt("gpt-live-1")}\n\nKurz antworten.\n\n# Hinweise des Nutzers\nHallo`);
    expect(s.delegation.responses.instructions).not.toContain("Kurz antworten.");
  });
});

describe("buildSessionConfig mit Direkt-Servern", () => {
  const direct = { id: 5, name: "Pantry", url: "https://pantry.example/mcp", description: "Vorrat", mode: "direct", confirm: "writes", token: "t" } as const;
  const mcpTools = (servers: object[]) =>
    (buildSessionConfig({ backendModel: "gpt-6-sol", backendEffort: "low", model: "gpt-live-1", promptAddition: "", servers: servers as any }) as any).delegation.responses.tools.filter((t: any) => t.type === "mcp");

  it("bildet einen Direkt-Server mit Token und writes ab", () => {
    expect(mcpTools([direct])).toEqual([
      {
        type: "mcp",
        server_label: "m5",
        server_url: "https://pantry.example/mcp",
        server_description: "Vorrat",
        headers: { Authorization: "Bearer t" },
        require_approval: { never: { read_only: true } },
      },
    ]);
  });

  it("ohne Token keine headers", () => {
    expect(mcpTools([{ ...direct, token: null }])[0]).not.toHaveProperty("headers");
  });

  it("bildet never und always ab", () => {
    expect(mcpTools([{ ...direct, confirm: "never" }])[0].require_approval).toBe("never");
    expect(mcpTools([{ ...direct, confirm: "always" }])[0].require_approval).toBe("always");
  });

  it("Proxy-Server werden kein mcp-Tool", () => {
    expect(mcpTools([{ ...direct, mode: "proxy" }])).toEqual([]);
  });
});

describe("POST /api/session", () => {
  const mk = (live: LiveClient, settings: SettingsStore = openSettingsStore(":memory:", config.settingsKey)) =>
    createApp({ config, live, ha: { callTool: async () => null }, settings, now: () => 0 });
  const cookieFor = async (app: ReturnType<typeof mk>) => {
    const res = await app.request("/api/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "geheim" }),
    });
    return res.headers.get("set-cookie")!.split(";")[0];
  };
  const post = (app: ReturnType<typeof mk>, body: unknown, cookie?: string) =>
    app.request("/api/session", {
      method: "POST",
      headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    });

  it("verlangt Auth", async () => {
    const app = mk({ create: async () => ({ id: "x", sdp: "y" }) });
    expect((await post(app, { sdp: "offer" })).status).toBe(401);
  });

  it("400 ohne sdp", async () => {
    const app = mk({ create: async () => ({ id: "x", sdp: "y" }) });
    expect((await post(app, {}, await cookieFor(app))).status).toBe(400);
  });

  it("liefert limits.idleS aus den Einstellungen und maxS 600", async () => {
    const settings = openSettingsStore(":memory:", config.settingsKey);
    settings.setLive({ ...settings.getLive(), browserIdleS: 45 });
    const app = mk({ create: async () => ({ id: "x", sdp: "y" }) }, settings);
    const res = await post(app, { sdp: "offer" }, await cookieFor(app));
    expect((await res.json()).limits).toEqual({ idleS: 45, maxS: 600 });
  });

  it("gibt die SDP-Antwort zurueck und reicht Offer und Session-Config durch", async () => {
    let seen: { session: any; sdp: string } | undefined;
    const app = mk({
      create: async (session, sdp) => {
        seen = { session, sdp };
        return { id: "live_123", sdp: "answer" };
      },
    });
    const res = await post(app, { sdp: "offer" }, await cookieFor(app));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sdp: "answer", id: "live_123", unreachable: [], limits: { idleS: 20, maxS: 600 } });
    expect(seen!.sdp).toBe("offer");
    expect(seen!.session.model).toBe("gpt-live-1.2");
    expect(seen!.session.delegation.responses.model).toBe("gpt-6-luna");
  });

  it("nimmt das gespeicherte Backend-Modell", async () => {
    const settings = openSettingsStore(":memory:", config.settingsKey);
    settings.setLive({ ...settings.getLive(), backendModel: "gpt-6-sol" });
    const sessions: any[] = [];
    const app = mk({ create: async (session) => (sessions.push(session), { id: "x", sdp: "y" }) }, settings);
    await post(app, { sdp: "o" }, await cookieFor(app));
    expect(sessions[0].delegation.responses.model).toBe("gpt-6-sol");
  });

  it("liest Zusatz und aktive Server bei jedem Start frisch aus dem Store", async () => {
    const settings = openSettingsStore(":memory:", config.settingsKey);
    const sessions: any[] = [];
    const app = mk({ create: async (session) => (sessions.push(session), { id: "x", sdp: "y" }) }, settings);
    const cookie = await cookieFor(app);
    const srv = { url: "http://x", mode: "direct", confirm: "writes", enabled: true } as const;
    settings.createServer({ ...srv, name: "MyPantry", description: "Vorrat" });
    settings.createServer({ ...srv, name: "Aus", description: "Nie", enabled: false });
    await post(app, { sdp: "o" }, cookie);
    settings.setPrompt("Neuer Text");
    await post(app, { sdp: "o" }, cookie);
    expect(sessions[0].instructions).not.toContain("Neuer Text");
    expect(sessions[1].instructions).toContain("# Hinweise des Nutzers\nNeuer Text");
    expect(sessions[1].instructions).toContain("- MyPantry: Vorrat");
    expect(sessions[1].instructions).not.toContain("Aus:");
  });

  it("haengt aktive Direkt-Server mit Token als mcp-Tool an, deaktivierte fehlen", async () => {
    const settings = openSettingsStore(":memory:", config.settingsKey);
    const sessions: any[] = [];
    const app = mk({ create: async (session) => (sessions.push(session), { id: "x", sdp: "y" }) }, settings);
    const srv = { url: "https://pantry.example/mcp", mode: "direct", confirm: "never", enabled: true } as const;
    const on = settings.createServer({ ...srv, name: "An", description: "Aktiv", token: "geheim-t" });
    settings.createServer({ ...srv, name: "Aus", description: "Nie", enabled: false });
    await post(app, { sdp: "o" }, await cookieFor(app));
    const mcp = sessions[0].delegation.responses.tools.filter((t: any) => t.type === "mcp");
    expect(mcp).toEqual([
      { type: "mcp", server_label: `m${on.id}`, server_url: srv.url, server_description: "Aktiv", headers: { Authorization: "Bearer geheim-t" }, require_approval: "never" },
    ]);
  });

  it("502 ohne Upstream-Fehlertext", async () => {
    const app = mk({
      create: async () => {
        throw new Error("Incorrect API key provided: sk-SECRETKEY");
      },
    });
    const res = await post(app, { sdp: "offer" }, await cookieFor(app));
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).not.toContain("sk-SECRETKEY");
    expect(JSON.parse(text).error).toBeTruthy();
  });
});

const envKey = existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")).OPENAI_API_KEY : undefined;
if (!envKey) console.info("OPENAI_API_KEY fehlt in .env: mcp-Tool gegen den echten LiveClient übersprungen");

describe.skipIf(!envKey)("echter LiveClient mit mcp-Tool", () => {
  it("akzeptiert ein mcp-Tool in delegation.responses.tools", async () => {
    const session = buildSessionConfig({ backendModel: "gpt-6-sol", backendEffort: "low",
      model: "gpt-live-1",
      promptAddition: "",
      servers: [{ id: 1, name: "Test", url: "https://example.com/mcp", description: "Test", mode: "direct", confirm: "writes", token: null }],
    });
    const err = await createLiveClient(envKey!)
      .create(session, "v=0")
      .then(() => null, (e: unknown) => (e instanceof Error ? e.message : String(e)));
    expect(err ?? "").not.toMatch(/tools/i);
  });
});

describe("Sprach-Prompt", () => {
  it("delegiert Starten, Stoppen und Lautstärke und nennt das Radio als Backend-Fähigkeit", () => {
    for (const model of ["gpt-live-1", "gpt-live-1.1", "gpt-live-1.2"] as const) {
      const p = voicePrompt(model);
      expect(p).toMatch(/Radio[^\n]*starten, stoppen[^\n]*lauter oder leiser/);
      expect(p).toMatch(/Das Backend kann[^\n]*Radio/);
    }
  });

  it("gpt-live-1: SpawnThinking-Fassung", () => {
    const p = voicePrompt("gpt-live-1");
    expect(p).toContain("Generate <|SpawnThinking|> when:");
    expect(p).toContain("Do not generate <|SpawnThinking|> when:");
    expect(p).not.toContain("Delegate to the backend when:");
    expect(p).toMatch(/Sage nie, dass du etwas startest, stoppst oder schaltest, ohne <\|SpawnThinking\|>/);
  });

  it("gpt-live-1.1 und 1.2: Delegate-Fassung ohne SpawnThinking", () => {
    for (const model of ["gpt-live-1.1", "gpt-live-1.2"] as const) {
      const p = voicePrompt(model);
      expect(p).toContain("Delegate to the backend when:");
      expect(p).toContain("Do not delegate when:");
      expect(p).not.toContain("SpawnThinking");
      expect(p).toContain("Sage nie, dass du etwas startest, stoppst oder schaltest, ohne an das Backend zu delegieren: du selbst kannst nichts ausführen.");
    }
  });

  it("verlangt vor dem Delegieren eine kurze Ansage", () => {
    for (const model of ["gpt-live-1", "gpt-live-1.1", "gpt-live-1.2"] as const) {
      expect(voicePrompt(model)).toContain("Wenn du delegierst, sage zuerst einen kurzen Satz, dass du nachschaust oder es erledigst, zum Beispiel „Ich schaue kurz nach.“ Dieser Satz ist kein Ergebnis.");
    }
  });

  it("Backend: unabhängige Werkzeuge im selben Schritt", () => {
    expect(BACKEND_PROMPT).toContain("im selben Schritt");
  });

  // Das Backend bekommt den Begrüßungsauftrag der Sitzung mit; ohne Transkript der Bitte begrüßte es, statt zu arbeiten.
  it("Backend: begrüßt nie und bittet um Wiederholung, wenn die Bitte des Nutzers im Transkript fehlt", () => {
    expect(BACKEND_PROMPT).toMatch(/Begrüßungsauftrag[^\n]*Du begrüßt nie/);
    expect(BACKEND_PROMPT).toMatch(/Fehlt dort seine Bitte, rate nicht und rufe kein Werkzeug auf[^\n]*wiederholen/);
  });

  it("Backend: Lautstärke nur mit device_volume, radio_volume gibt es nicht", () => {
    expect(BACKEND_PROMPT).toMatch(/Lautstärke nur mit device_volume, nie mit ha_call_service/);
    expect(BACKEND_PROMPT).toMatch(/„lauter“[^\n]*change[^\n]*1/);
    expect(BACKEND_PROMPT).not.toContain("radio_volume");
  });
});

describe("Reasoning und parallele Aufrufe", () => {
  it("sendet Stufe und parallel_tool_calls, Modell, Werkzeuge und tool_choice bleiben", () => {
    const s = buildSessionConfig({ backendModel: "gpt-6-sol", backendEffort: "none", model: "gpt-live-1.2", promptAddition: "", servers: [] }) as any;
    expect(s.delegation.responses.reasoning).toEqual({ effort: "none" });
    expect(s.delegation.responses.parallel_tool_calls).toBe(true);
    expect(s.delegation.responses.model).toBe("gpt-6-sol");
    expect(s.delegation.responses.tool_choice).toBe("auto");
    expect(s.delegation.responses.tools).toContainEqual({ type: "web_search" });
  });

  it("Browser-Sitzung: gespeicherte Stufe und Sprach-Prompt des gespeicherten Modells", async () => {
    const store = openSettingsStore(":memory:", config.settingsKey);
    store.setLive({ ...store.getLive(), model: "gpt-live-1.1", backendEffort: "high" });
    const s = sessionFromSettings(store, { servers: [], tools: [] }) as any;
    expect(s.delegation.responses.reasoning).toEqual({ effort: "high" });
    expect(s.instructions).toBe(voicePrompt("gpt-live-1.1"));
    store.close();
  });
});
