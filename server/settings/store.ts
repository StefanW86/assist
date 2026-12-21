import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isBackendModel, LIVE_DEFAULTS, type Confirm, type LiveSettings, type Mode, type ServerData } from "./validate.ts";

export type ServerView = {
  id: number;
  name: string;
  url: string;
  description: string;
  mode: Mode;
  confirm: Confirm;
  enabled: boolean;
  hasToken: boolean;
};
export type Device = { id: number; name: string; enabled: boolean; mediaPlayer: string | null; createdAt: string };
export type RadioFavorite = { id: number; name: string; url: string };
export type SettingsStore = ReturnType<typeof openSettingsStore>;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mcp_servers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE, url TEXT NOT NULL, description TEXT NOT NULL,
  token_enc TEXT, mode TEXT NOT NULL CHECK (mode IN ('proxy','direct')),
  confirm TEXT NOT NULL DEFAULT 'writes' CHECK (confirm IN ('never','writes','always')),
  enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  token_enc TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, media_player TEXT);
CREATE TABLE IF NOT EXISTS radio_favorites (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, url TEXT NOT NULL, created_at TEXT NOT NULL);`;
const DEVICE_VIEW = "SELECT id, name, enabled, media_player AS mediaPlayer, created_at AS createdAt FROM devices";
const FAVORITE_VIEW = "SELECT id, name, url FROM radio_favorites";
const LIVE_KEYS: Record<keyof LiveSettings, string> = {
  model: "live_model",
  backendModel: "live_backend_model",
  backendEffort: "backend_effort",
  followUpS: "follow_up_s",
  sessionMaxS: "session_max_s",
  browserIdleS: "browser_idle_s",
  deviceGainPct: "device_gain_pct",
  deviceGreeting: "device_greeting",
  deviceFarewell: "device_farewell",
};
const sha256 = (v: string) => createHash("sha256").update(v).digest();
const VIEW = "SELECT id, name, url, description, mode, confirm, enabled, token_enc IS NOT NULL AS hasToken FROM mcp_servers";

/**
 * Opens (and creates) the settings DB; tokens are stored AES-256-GCM encrypted as base64(iv|tag|ciphertext).
 * `backendModelFallback` (LIVE_BACKEND_MODEL) gilt, solange kein Backend-Modell gespeichert ist.
 */
export function openSettingsStore(file: string, keyHex: string, backendModelFallback?: string) {
  const defaults = { ...LIVE_DEFAULTS, ...(isBackendModel(backendModelFallback) ? { backendModel: backendModelFallback } : {}) };
  const key = Buffer.from(keyHex, "hex");
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);
  if (!db.prepare("PRAGMA table_info(devices)").all().some((c) => c.name === "media_player")) db.exec("ALTER TABLE devices ADD COLUMN media_player TEXT");

  const encrypt = (plain: string) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", key, iv);
    const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString("base64");
  };
  const decrypt = (stored: string) => {
    const raw = Buffer.from(stored, "base64");
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  };
  const toView = (row: Record<string, unknown>): ServerView => ({
    ...(row as Omit<ServerView, "enabled" | "hasToken">),
    enabled: row.enabled === 1,
    hasToken: row.hasToken === 1,
  });
  const toDevice = (row: Record<string, unknown>): Device => ({ ...(row as Omit<Device, "enabled">), enabled: row.enabled === 1 });
  const getDevice = (id: number) => {
    const row = db.prepare(`${DEVICE_VIEW} WHERE id = ?`).get(id);
    return row ? toDevice(row) : null;
  };
  const getFavorite = (id: number) => (db.prepare(`${FAVORITE_VIEW} WHERE id = ?`).get(id) as RadioFavorite | undefined) ?? null;
  const newToken = () => randomBytes(32).toString("base64url");
  const setting = (key: string) => db.prepare("SELECT value FROM settings WHERE key = ?").get(key)?.value as string | undefined;
  const putSetting = (key: string, value: string) =>
    db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(key, value);
  const getServer = (id: number) => {
    const row = db.prepare(`${VIEW} WHERE id = ?`).get(id);
    return row ? toView(row) : null;
  };

  return {
    getPrompt: () => setting("prompt_addition") ?? "",
    setPrompt: (prompt: string) => putSetting("prompt_addition", prompt),
    getLive: (): LiveSettings => {
      const out: Record<string, unknown> = {};
      for (const [field, key] of Object.entries(LIVE_KEYS)) {
        const v = setting(key);
        const fallback = defaults[field as keyof LiveSettings];
        out[field] = v === undefined ? fallback : typeof fallback === "boolean" ? v === "1" : typeof fallback === "number" ? Number(v) : v;
      }
      return out as LiveSettings;
    },
    setLive: (v: LiveSettings) => {
      for (const [field, key] of Object.entries(LIVE_KEYS)) {
        const value = v[field as keyof LiveSettings];
        putSetting(key, typeof value === "boolean" ? (value ? "1" : "0") : String(value));
      }
    },
    listDevices: () => db.prepare(`${DEVICE_VIEW} ORDER BY name`).all().map(toDevice),
    /** The token is returned only here and by renewDeviceToken; it is stored encrypted. */
    createDevice: (name: string) => {
      const token = newToken();
      const { lastInsertRowid } = db.prepare("INSERT INTO devices (name, token_enc, created_at) VALUES (?, ?, ?)").run(name, encrypt(token), new Date().toISOString());
      return { device: getDevice(Number(lastInsertRowid))!, token };
    },
    renewDeviceToken: (id: number): string | null => {
      const token = newToken();
      return db.prepare("UPDATE devices SET token_enc = ? WHERE id = ?").run(encrypt(token), id).changes > 0 ? token : null;
    },
    /** `mediaPlayer` undefined = unverändert, null = keiner. */
    updateDevice: (id: number, d: { name: string; enabled: boolean; mediaPlayer?: string | null }): Device | null => {
      db.prepare("UPDATE devices SET name = ?, enabled = ?, media_player = CASE WHEN ? THEN media_player ELSE ? END WHERE id = ?").run(
        d.name,
        d.enabled ? 1 : 0,
        d.mediaPlayer === undefined ? 1 : 0,
        d.mediaPlayer ?? null,
        id,
      );
      return getDevice(id);
    },
    deleteDevice: (id: number) => db.prepare("DELETE FROM devices WHERE id = ?").run(id).changes > 0,
    /** Compares against all active tokens without early exit (constant work per lookup). */
    findDeviceByToken: (token: string): Device | null => {
      const wanted = sha256(token);
      let found: number | null = null;
      for (const row of db.prepare("SELECT id, token_enc FROM devices WHERE enabled = 1").all()) {
        if (timingSafeEqual(sha256(decrypt(row.token_enc as string)), wanted)) found = row.id as number;
      }
      return found === null ? null : getDevice(found);
    },
    listFavorites: (): RadioFavorite[] => db.prepare(`${FAVORITE_VIEW} ORDER BY name`).all() as RadioFavorite[],
    createFavorite: (f: { name: string; url: string }): RadioFavorite => {
      const { lastInsertRowid } = db.prepare("INSERT INTO radio_favorites (name, url, created_at) VALUES (?, ?, ?)").run(f.name, f.url, new Date().toISOString());
      return getFavorite(Number(lastInsertRowid))!;
    },
    updateFavorite: (id: number, f: { name: string; url: string }): RadioFavorite | null => {
      db.prepare("UPDATE radio_favorites SET name = ?, url = ? WHERE id = ?").run(f.name, f.url, id);
      return getFavorite(id);
    },
    deleteFavorite: (id: number) => db.prepare("DELETE FROM radio_favorites WHERE id = ?").run(id).changes > 0,
    listServers: () => db.prepare(`${VIEW} ORDER BY name`).all().map(toView),
    createServer: (s: ServerData): ServerView => {
      const now = new Date().toISOString();
      const { lastInsertRowid } = db
        .prepare("INSERT INTO mcp_servers (name, url, description, token_enc, mode, confirm, enabled, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(s.name, s.url, s.description, s.token ? encrypt(s.token) : null, s.mode, s.confirm, s.enabled ? 1 : 0, now, now);
      return getServer(Number(lastInsertRowid))!;
    },
    updateServer: (id: number, s: ServerData): ServerView | null => {
      const keepToken = s.token === undefined || s.token === "";
      db.prepare(
        "UPDATE mcp_servers SET name = ?, url = ?, description = ?, token_enc = CASE WHEN ? THEN token_enc ELSE ? END, mode = ?, confirm = ?, enabled = ?, updated_at = ? WHERE id = ?",
      ).run(s.name, s.url, s.description, keepToken ? 1 : 0, s.token ? encrypt(s.token) : null, s.mode, s.confirm, s.enabled ? 1 : 0, new Date().toISOString(), id);
      return getServer(id);
    },
    deleteServer: (id: number) => db.prepare("DELETE FROM mcp_servers WHERE id = ?").run(id).changes > 0,
    /** Decrypted token, server-internal only – never send it to the client or into logs. */
    getServerSecret: (id: number): string | null => {
      const row = db.prepare("SELECT token_enc FROM mcp_servers WHERE id = ?").get(id);
      return typeof row?.token_enc === "string" ? decrypt(row.token_enc) : null;
    },
    getServerUpdatedAt: (id: number): string | null => (db.prepare("SELECT updated_at FROM mcp_servers WHERE id = ?").get(id)?.updated_at as string) ?? null,
    close: () => db.close(),
  };
}
