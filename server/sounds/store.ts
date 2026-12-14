import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Config } from "../config.ts";
import { deviceHost } from "../device/server.ts";
import { detectFormat, type SoundFormat } from "./format.ts";

export type Sound = { id: number; name: string; format: SoundFormat; size: number };
export type RingTones = { timer: number | null; alarm: number | null };
export type SoundStore = ReturnType<typeof openSoundStore>;

const MAX_NAME = 40;
const MAX_SIZE = 2 * 1024 * 1024;
const MAX_SOUNDS = 20;
const NOT_FOUND = "Ton nicht gefunden.";
const TONE_KEYS = { timer: "ring_sound_timer", alarm: "ring_sound_alarm" } as const;

// settings gehört dem Einstellungs-Speicher; hier nur angelegt, damit der Ton-Speicher auch allein (":memory:") öffnet.
const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ring_sounds (
  id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, file TEXT NOT NULL UNIQUE,
  format TEXT NOT NULL, size INTEGER NOT NULL, created_at TEXT NOT NULL);`;
const VIEW = "SELECT id, name, format, size FROM ring_sounds";

/** Eigene Klingeltöne: Einträge in der DB, Dateien unter zufälligem Namen in `dir`. */
export function openSoundStore(file: string, dir: string) {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(SCHEMA);

  const row = (id: number) => db.prepare("SELECT file, format FROM ring_sounds WHERE id = ?").get(id) as { file: string; format: SoundFormat } | undefined;
  const exists = (id: unknown) => Number.isInteger(id) && !!row(id as number);
  const tone = (kind: keyof RingTones) => {
    const v = db.prepare("SELECT value FROM settings WHERE key = ?").get(TONE_KEYS[kind])?.value;
    return v === undefined ? null : Number(v);
  };
  const setTone = (kind: keyof RingTones, id: number | null) =>
    id === null
      ? db.prepare("DELETE FROM settings WHERE key = ?").run(TONE_KEYS[kind])
      : db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value").run(TONE_KEYS[kind], String(id));
  /** Pfad und Format, solange die Datei auf der Platte liegt. */
  const stored = (r: { file: string; format: SoundFormat } | undefined) => (r && existsSync(join(dir, r.file)) ? { ...r, path: join(dir, r.file) } : null);

  return {
    list: () => db.prepare(`${VIEW} ORDER BY name`).all() as Sound[],

    /** Prüft Name und Inhalt, schreibt erst danach die Datei; scheitert der Eintrag, wird sie wieder gelöscht. */
    add(name: unknown, data: Uint8Array | undefined): { sound: Sound } | { errors: Record<string, string> } {
      const errors: Record<string, string> = {};
      const trimmed = typeof name === "string" ? name.trim() : "";
      if (!trimmed || trimmed.length > MAX_NAME) errors.name = `Bitte einen Namen angeben (höchstens ${MAX_NAME} Zeichen).`;
      else if (db.prepare("SELECT 1 FROM ring_sounds WHERE name = ?").get(trimmed)) errors.name = "Es gibt schon einen Ton mit diesem Namen.";
      const format = data && detectFormat(data);
      if (!data) errors.file = "Bitte eine Datei wählen.";
      else if ((db.prepare("SELECT count(*) AS n FROM ring_sounds").get()!.n as number) >= MAX_SOUNDS) errors.file = `Höchstens ${MAX_SOUNDS} Töne.`;
      else if (data.length > MAX_SIZE) errors.file = "Die Datei ist größer als 2 MB.";
      else if (!format) errors.file = "Nur FLAC, MP3 oder WAV.";
      if (Object.keys(errors).length || !data || !format) return { errors };

      const file = `${randomBytes(32).toString("base64url")}.${format}`;
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, file), data);
      try {
        const { lastInsertRowid } = db
          .prepare("INSERT INTO ring_sounds (name, file, format, size, created_at) VALUES (?, ?, ?, ?, ?)")
          .run(trimmed, file, format, data.length, new Date().toISOString());
        return { sound: db.prepare(`${VIEW} WHERE id = ?`).get(lastInsertRowid) as Sound };
      } catch (e) {
        rmSync(join(dir, file), { force: true });
        throw e;
      }
    },

    /** Löscht Datei und Eintrag; war der Ton gewählt, gilt wieder der eingebaute. */
    remove(id: number) {
      const r = row(id);
      if (!r) return false;
      for (const kind of ["timer", "alarm"] as const) if (tone(kind) === id) setTone(kind, null);
      db.prepare("DELETE FROM ring_sounds WHERE id = ?").run(id);
      rmSync(join(dir, r.file), { force: true });
      return true;
    },

    file: (id: number) => stored(row(id)),
    /** Nur über die Tabelle, nie über einen Pfad aus der Anfrage. */
    byFile: (file: string) => stored(db.prepare("SELECT file, format FROM ring_sounds WHERE file = ?").get(file) as { file: string; format: SoundFormat } | undefined),

    tones: (): RingTones => ({ timer: tone("timer"), alarm: tone("alarm") }),
    setTones(input: unknown): Record<string, string> | null {
      const t = (input ?? {}) as Record<string, unknown>;
      const errors: Record<string, string> = {};
      for (const kind of ["timer", "alarm"] as const) if (t[kind] !== null && !exists(t[kind])) errors[kind] = NOT_FOUND;
      if (Object.keys(errors).length) return errors;
      for (const kind of ["timer", "alarm"] as const) setTone(kind, t[kind] as number | null);
      return null;
    },

    /** Adresse des für die Art gewählten Tons am Geräte-Port; ohne Wahl, Datei oder Geräte-Port keine. */
    ringUrl(kind: keyof RingTones, config: Pick<Config, "deviceBind" | "devicePort">) {
      const host = deviceHost(config);
      const id = tone(kind);
      const s = host && id !== null ? stored(row(id)) : null;
      return s ? `http://${host}/device/sound/${s.file}` : undefined;
    },

    close: () => db.close(),
  };
}
