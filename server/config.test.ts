import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.ts";

const base = {
  OPENAI_API_KEY: "k",
  APP_PASSWORD: "p",
  SESSION_SECRET: "s".repeat(32),
  HA_MCP_URL: "http://ha/mcp",
  SETTINGS_KEY: "0123456789abcdef".repeat(4),
};

describe("loadConfig", () => {
  for (const name of Object.keys(base)) {
    it(`wirft wenn ${name} fehlt`, () => {
      const env: Record<string, string | undefined> = { ...base };
      delete env[name];
      expect(() => loadConfig(env)).toThrow(name);
    });
  }

  it("SESSION_SECRET braucht mindestens 32 Zeichen", () => {
    expect(() => loadConfig({ ...base, SESSION_SECRET: "s".repeat(31) })).toThrow("SESSION_SECRET");
  });

  it("SETTINGS_KEY fehlt bzw. ist ungültig", () => {
    const { SETTINGS_KEY: _, ...without } = base;
    expect(() => loadConfig(without)).toThrow("Umgebungsvariable SETTINGS_KEY fehlt");
    expect(() => loadConfig({ ...base, SETTINGS_KEY: "abc" })).toThrow("SETTINGS_KEY muss 64 Hex-Zeichen haben");
    expect(() => loadConfig({ ...base, SETTINGS_KEY: "g".repeat(64) })).toThrow("SETTINGS_KEY muss 64 Hex-Zeichen haben");
  });

  it("setzt Defaults", () => {
    const c = loadConfig(base);
    expect(c.liveBackendModel).toBe("gpt-6-luna");
    expect(c.port).toBe(8080);
    expect(c.haConfirmEntities).toEqual([]);
    expect(c.haEntityAllowlist).toBeNull();
    expect(c.haToken).toBeUndefined();
    expect(c.dataDir).toBe("./data");
    expect(c.settingsKey).toBe(base.SETTINGS_KEY);
  });

  it("Geräte-Endpunkt: ohne Variablen leer, sonst aus DEVICE_PORT/DEVICE_BIND; liveWsUrl mit Standard", () => {
    const c = loadConfig(base);
    expect(c.devicePort).toBeUndefined();
    expect(c.deviceBind).toBeUndefined();
    expect(c.liveWsUrl).toBe("wss://api.openai.com/v1/live/sessions");
    const d = loadConfig({ ...base, DEVICE_PORT: "8099", DEVICE_BIND: "0.0.0.0", OPENAI_LIVE_WS_URL: "ws://127.0.0.1:1/x" });
    expect([d.devicePort, d.deviceBind, d.liveWsUrl]).toEqual([8099, "0.0.0.0", "ws://127.0.0.1:1/x"]);
  });

  it("LIVE_WARM: fehlt → an, \"0\" → aus, \"1\" → an", () => {
    expect(loadConfig(base).liveWarm).toBe(true);
    expect(loadConfig({ ...base, LIVE_WARM: "0" }).liveWarm).toBe(false);
    expect(loadConfig({ ...base, LIVE_WARM: "1" }).liveWarm).toBe(true);
  });

  it("parst Listen", () => {
    const c = loadConfig({ ...base, HA_CONFIRM_ENTITIES: " switch.garage , lock.x", HA_ENTITY_ALLOWLIST: "" });
    expect(c.haConfirmEntities).toEqual(["switch.garage", "lock.x"]);
    expect(c.haEntityAllowlist).toBeNull();
    expect(loadConfig({ ...base, HA_ENTITY_ALLOWLIST: "a.b, c.d", PORT: "9000" })).toMatchObject({
      haEntityAllowlist: ["a.b", "c.d"],
      port: 9000,
    });
  });
});
