import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "../config.ts";
import { ConfirmationStore } from "../ha/guard.ts";
import { createRadio } from "../radio/radio.ts";
import { openScheduleStore } from "../schedule/store.ts";
import { openSettingsStore } from "../settings/store.ts";
import { createTools } from "../tools.ts";

export const T0 = Date.parse("2026-12-13T17:20:00.000Z"); // Sonntag 13.12.2026 18:20 Berlin
const config = { haConfirmEntities: [], haEntityAllowlist: null, liveBackendModel: "m" } as unknown as Config;

type Ha = { callTool: (name: string, args: Record<string, unknown>) => Promise<unknown> };
const okHa: Ha = { callTool: async (name) => (name === "ha_get_state" ? { data: { state: "idle", attributes: { volume_level: 0.3 } } } : { success: true }) };

/** Werkzeuge mit eigener DB in einem temporären Verzeichnis, Testuhr und den angegebenen Geräten. */
export function toolsEnv({ devices, ha = okHa }: { devices: string[]; ha?: Ha }) {
  const dir = mkdtempSync(join(tmpdir(), "assist-tools-"));
  const file = join(dir, "assist.db");
  const clock = { t: T0 };
  const settings = openSettingsStore(file, "ab".repeat(32));
  const ids = Object.fromEntries(devices.map((name) => [name, settings.createDevice(name).device.id]));
  const schedule = openScheduleStore(file, () => clock.t);
  const radio = createRadio({ ha, settings });
  const tools = createTools({ ha, config, settings, store: new ConfirmationStore(() => clock.t), schedule, radio, now: () => clock.t });
  return {
    tools,
    settings,
    schedule,
    radio,
    ids,
    clock,
    config,
    close: () => {
      schedule.close();
      settings.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
