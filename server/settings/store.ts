import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Confirm, Mode, ServerData } from "./validate.ts";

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
export type SettingsStore = ReturnType<typeof openSettingsStore>;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS mcp_servers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE, url TEXT NOT NULL, description TEXT NOT NULL,
  token_enc TEXT, mode TEXT NOT NULL CHECK (mode IN ('proxy','direct')),
  confirm TEXT NOT NULL DEFAULT 'writes' CHECK (confirm IN ('never','writes','always')),
  enabled INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);`;
const VIEW = "SELECT id, name, url, description, mode, confirm, enabled, token_enc IS NOT NULL AS hasToken FROM mcp_servers";

/** Opens (and creates) the settings DB; tokens are stored AES-256-GCM encrypted as base64(iv|tag|ciphertext). */
export function openSettingsStore(file: string, keyHex: string) {
  const key = Buffer.from(keyHex, "hex");
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);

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
  const getServer = (id: number) => {
    const row = db.prepare(`${VIEW} WHERE id = ?`).get(id);
    return row ? toView(row) : null;
  };

  return {
    getPrompt: () => (db.prepare("SELECT value FROM settings WHERE key = 'prompt_addition'").get()?.value as string) ?? "",
    setPrompt: (prompt: string) => {
      db.prepare("INSERT INTO settings (key, value) VALUES ('prompt_addition', ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(prompt);
    },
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
