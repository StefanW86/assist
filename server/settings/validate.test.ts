import { describe, expect, it } from "vitest";
import { validateLive, validatePrompt, validateServer } from "./validate.ts";

const ok = {
  name: "Pantry",
  url: "https://pantry.example.com/api/mcp",
  description: "Vorräte verwalten",
  mode: "proxy",
  confirm: "writes",
  enabled: true,
};
const errors = (input: Record<string, unknown>, otherNames: string[] = []) => {
  const r = validateServer({ ...ok, ...input }, otherNames);
  return r.ok ? {} : r.errors;
};
const DIRECT = "Braucht eine öffentliche https-Adresse. Für 192.168.… „Über Assist-Server“ wählen.";

describe("validateServer", () => {
  it("gültige Eingabe ohne Fehler", () => {
    expect(validateServer(ok, ["Andere"])).toMatchObject({ ok: true, value: { name: "Pantry" } });
  });

  it("Name leer oder 41 Zeichen", () => {
    const text = "Bitte einen Namen angeben (höchstens 40 Zeichen).";
    expect(errors({ name: "" }).name).toBe(text);
    expect(errors({ name: "   " }).name).toBe(text);
    expect(errors({ name: "x".repeat(41) }).name).toBe(text);
    expect(errors({ name: "x".repeat(40) }).name).toBeUndefined();
  });

  it("Name doppelt ohne Groß-/Kleinschreibung", () => {
    expect(errors({ name: "mypantry" }, ["MyPantry"]).name).toBe("Es gibt schon einen Server mit diesem Namen.");
  });

  it("URL muss http(s) sein", () => {
    expect(errors({ url: "ftp://x" }).url).toBe("Bitte eine gültige http(s)-Adresse angeben.");
    expect(errors({ url: "" }).url).toBe("Bitte eine gültige http(s)-Adresse angeben.");
    expect(errors({ url: "http://192.168.178.40:8086/mcp" }).url).toBeUndefined();
  });

  it("Beschreibung Pflicht, höchstens 300 Zeichen", () => {
    const text = "Bitte beschreiben, wofür der Server da ist.";
    expect(errors({ description: "" }).description).toBe(text);
    expect(errors({ description: "x".repeat(301) }).description).toBe(text);
  });

  it("Token höchstens 4096 Zeichen", () => {
    expect(errors({ token: "t".repeat(4097) }).token).toBeDefined();
    expect(errors({ token: "t".repeat(4096) }).token).toBeUndefined();
  });

  it("mode, confirm, enabled nur erlaubte Werte", () => {
    expect(errors({ mode: "x" }).mode).toBeDefined();
    expect(errors({ confirm: "sometimes" }).confirm).toBeDefined();
    expect(errors({ enabled: "ja" }).enabled).toBeDefined();
  });

  for (const url of ["http://example.com", "https://192.168.178.40", "https://localhost", "https://nas.local", "https://[::1]", "https://localhost.", "https://nas.local.", "https://[::]"]) {
    it(`Direkt-Modus lehnt ${url} ab`, () => {
      expect(errors({ mode: "direct", url }).mode).toBe(DIRECT);
    });
  }

  it("Direkt-Modus mit öffentlicher https-Adresse ok", () => {
    expect(validateServer({ ...ok, mode: "direct" }, []).ok).toBe(true);
  });
});

describe("validatePrompt", () => {
  it("höchstens 4000 Zeichen", () => {
    expect(validatePrompt("x".repeat(4000))).toBeNull();
    expect(validatePrompt("x".repeat(4001))).toBe("Höchstens 4000 Zeichen.");
  });
});

describe("validateLive", () => {
  const live = { model: "gpt-live-1.2", backendModel: "gpt-6-luna", backendEffort: "low", followUpS: 6, sessionMaxS: 120, browserIdleS: 20, deviceGainPct: 100, deviceGreeting: false, deviceFarewell: true };
  it("akzeptiert Grenzwerte", () => {
    const low = { ...live, model: "gpt-live-1", backendModel: "gpt-6-sol", followUpS: 2, sessionMaxS: 600, browserIdleS: 5 };
    expect(validateLive(low)).toEqual({ ok: true, value: low });
    expect(validateLive({ ...live, model: "gpt-live-1.1" }).ok).toBe(true);
    for (const backendEffort of ["none", "low", "medium", "high"]) expect(validateLive({ ...live, backendEffort }).ok).toBe(true);
    expect(validateLive({ ...live, followUpS: 30, sessionMaxS: 30, browserIdleS: 300, deviceGainPct: 800 }).ok).toBe(true);
  });
  it("lehnt Werte außerhalb, Kommazahlen und Texte ab", () => {
    for (const bad of [{ followUpS: 31 }, { sessionMaxS: 29 }, { deviceGainPct: 99 }, { deviceGainPct: 801 }, { deviceGainPct: 150.5 }, { deviceGainPct: undefined }, { browserIdleS: 301 }, { followUpS: 2.5 }, { followUpS: "6" }, { model: "gpt-live-2" }]) {
      const r = validateLive({ ...live, ...bad });
      expect(r.ok).toBe(false);
    }
  });
  it("Schalter und Backend-Modell: fehlend oder falscher Typ → Fehler am Feld", () => {
    for (const [field, value] of [["deviceGreeting", "1"], ["deviceGreeting", undefined], ["deviceFarewell", 1], ["deviceFarewell", undefined], ["backendModel", "gpt-5"], ["backendModel", undefined], ["backendEffort", "max"], ["backendEffort", 1], ["backendEffort", undefined]] as const) {
      const r = validateLive({ ...live, [field]: value });
      expect(r).toEqual({ ok: false, errors: { [field]: "Ungültiger Wert." } });
    }
  });
});
