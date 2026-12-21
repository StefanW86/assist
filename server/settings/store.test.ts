import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { openSettingsStore, type SettingsStore } from "./store.ts";

const KEY = "ab".repeat(32);
const dirs: string[] = [];
const stores: SettingsStore[] = [];
afterEach(() => {
  stores.splice(0).forEach((s) => s.close());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});
function open() {
  const dir = mkdtempSync(join(tmpdir(), "assist-store-"));
  dirs.push(dir);
  const file = join(dir, "assist.db");
  const store = openSettingsStore(file, KEY);
  stores.push(store);
  return { store, file };
}

describe("Geräte", () => {
  it("findDeviceByToken: richtiges, erneuertes, gesperrtes, gelöschtes und falsches Token", () => {
    const { store } = open();
    const { device, token } = store.createDevice("Küche");
    expect(store.findDeviceByToken(token)?.id).toBe(device.id);
    expect(store.findDeviceByToken(token + "x")).toBeNull();

    const renewed = store.renewDeviceToken(device.id)!;
    expect(store.findDeviceByToken(token)).toBeNull();
    expect(store.findDeviceByToken(renewed)?.id).toBe(device.id);

    store.updateDevice(device.id, { name: "Küche", enabled: false });
    expect(store.findDeviceByToken(renewed)).toBeNull();
    store.updateDevice(device.id, { name: "Küche", enabled: true });
    expect(store.findDeviceByToken(renewed)?.id).toBe(device.id);

    expect(store.deleteDevice(device.id)).toBe(true);
    expect(store.findDeviceByToken(renewed)).toBeNull();
    expect(store.renewDeviceToken(device.id)).toBeNull();
  });

  it("Token hat 32 Zufallsbytes (base64url) und liegt nicht im Klartext in der DB-Datei", () => {
    const { store, file } = open();
    const { token } = store.createDevice("Bad");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    store.close();
    stores.splice(0);
    expect(readFileSync(file).includes(token)).toBe(false);
  });

  it("listDevices ohne Token; updateDevice liefert das Gerät bzw. null", () => {
    const { store } = open();
    const { device } = store.createDevice("Bad");
    expect(store.listDevices()).toEqual([{ id: device.id, name: "Bad", enabled: true, mediaPlayer: null, createdAt: expect.any(String) }]);
    expect(store.updateDevice(device.id, { name: "Flur", enabled: false })).toEqual({ ...device, name: "Flur", enabled: false });
    expect(store.updateDevice(99, { name: "x", enabled: true })).toBeNull();
  });
});

describe("Live-Einstellungen", () => {
  const defaults = { model: "gpt-live-1.2", backendModel: "gpt-6-luna", backendEffort: "low", followUpS: 6, sessionMaxS: 120, browserIdleS: 20, deviceGainPct: 100, deviceGreeting: false, deviceFarewell: false };

  it("Standardwerte, dann gesetzte Werte", () => {
    const { store } = open();
    expect(store.getLive()).toEqual(defaults);
    const v = { model: "gpt-live-1" as const, backendModel: "gpt-6-sol" as const, backendEffort: "high" as const, followUpS: 3, sessionMaxS: 60, browserIdleS: 10, deviceGainPct: 350, deviceGreeting: true, deviceFarewell: false };
    store.setLive(v);
    expect(store.getLive()).toEqual(v);
  });

  it("Begrüßung und Verabschiedung bleiben über ein Neuöffnen erhalten", () => {
    const { store, file } = open();
    store.setLive({ ...store.getLive(), deviceGreeting: true, deviceFarewell: true });
    store.close();
    stores.splice(0);
    const again = openSettingsStore(file, KEY);
    stores.push(again);
    expect(again.getLive()).toMatchObject({ deviceGreeting: true, deviceFarewell: true });
  });

  it("Reasoning: gespeicherte Stufe bleibt über ein Neuöffnen erhalten; fehlt sie in alter DB, gilt low", () => {
    const { store, file } = open();
    store.setLive({ ...store.getLive(), backendEffort: "high" });
    store.close();
    stores.splice(0);
    const again = openSettingsStore(file, KEY);
    stores.push(again);
    expect(again.getLive().backendEffort).toBe("high");
    const old = new DatabaseSync(file);
    old.prepare("DELETE FROM settings WHERE key = 'backend_effort'").run();
    old.close();
    const third = openSettingsStore(file, KEY);
    stores.push(third);
    expect(third.getLive()).toMatchObject({ backendEffort: "low", followUpS: 6 });
  });

  it("Backend-Modell: ohne gespeicherten Wert der aus der Konfiguration, unbekannter dort → gpt-6-luna", () => {
    const mem = (fallback?: string) => {
      const store = openSettingsStore(":memory:", KEY, fallback);
      stores.push(store);
      return store;
    };
    expect(mem("gpt-6-sol").getLive().backendModel).toBe("gpt-6-sol");
    expect(mem("gpt-9-unbekannt").getLive().backendModel).toBe("gpt-6-luna");
    const store = mem("gpt-6-sol");
    store.setLive({ ...store.getLive(), backendModel: "gpt-6-luna" });
    expect(store.getLive().backendModel).toBe("gpt-6-luna");
  });
});

describe("Migration", () => {
  it("ergänzt devices.media_player in alter DB, auch beim zweiten Öffnen", () => {
    const dir = mkdtempSync(join(tmpdir(), "assist-store-"));
    dirs.push(dir);
    const file = join(dir, "assist.db");
    const old = new DatabaseSync(file);
    old.exec(`CREATE TABLE devices (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, token_enc TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL);
      INSERT INTO devices (name, token_enc, created_at) VALUES ('Küche', 'x', '2026-01-01T00:00:00Z')`);
    old.close();
    for (let i = 0; i < 2; i++) {
      const store = openSettingsStore(file, KEY);
      expect(store.listDevices()).toEqual([{ id: 1, name: "Küche", enabled: true, mediaPlayer: null, createdAt: "2026-01-01T00:00:00Z" }]);
      store.close();
    }
  });
});
