import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openSettingsStore } from "../settings/store.ts";
import { openSoundStore } from "../sounds/store.ts";

/** Gültige Köpfe genügen; nur ID3-MP3 ist hier mit Inhalt aufgefüllt. */
export const MP3 = Buffer.concat([Buffer.from("ID3\x04\x00\x00\x00\x00\x00\x00", "latin1"), Buffer.alloc(100, 7)]);
export const FLAC = Buffer.from("fLaC\x00\x00\x00\x22", "latin1");
export const WAV = Buffer.from("RIFF\x24\x00\x00\x00WAVEfmt ", "latin1");
export const MP3_SYNC = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0x00]);
export const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

/** Einstellungen und Töne mit eigener DB und eigenem sounds-Ordner in einem temporären Verzeichnis. */
export function soundEnv() {
  const dir = mkdtempSync(join(tmpdir(), "assist-sounds-"));
  const file = join(dir, "assist.db");
  const soundDir = join(dir, "sounds");
  const settings = openSettingsStore(file, "ab".repeat(32));
  const sounds = openSoundStore(file, soundDir);
  return {
    dir,
    file,
    soundDir,
    settings,
    sounds,
    close: () => {
      sounds.close();
      settings.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
