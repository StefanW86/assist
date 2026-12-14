import { DEVICE_PARAM, type DeviceTool, functionTool, resolveDevice } from "../deviceTarget.ts";
import type { SettingsStore } from "../settings/store.ts";
import type { Volume, VolumeRequest } from "./volume.ts";

export const VOLUME_TOOL_DEFS = [
  functionTool(
    "device_volume",
    "Liest, setzt oder ändert die Lautstärke am Gerät (Musik und Stimme).",
    {
      action: { type: "string", enum: ["set", "change", "get"], description: "set: auf volume_pct setzen; change: um steps ändern; get: abfragen" },
      volume_pct: { type: "integer", description: "bei set: Lautstärke 1 bis 100 Prozent" },
      steps: { type: "integer", description: "bei change: Schritte zu je 10 Prozentpunkten, positiv = lauter, negativ = leiser" },
      device: DEVICE_PARAM,
    },
    ["action"],
  ),
];

const parse = (args: Record<string, unknown>): VolumeRequest | null => {
  if (args.action === "get") return { action: "get" };
  if (args.action === "set" && Number.isInteger(args.volume_pct)) return { action: "set", pct: args.volume_pct as number };
  if (args.action === "change" && Number.isInteger(args.steps) && args.steps !== 0) return { action: "change", steps: args.steps as number };
  return null;
};

export function volumeTools({ volume, settings }: { volume: Volume; settings: Pick<SettingsStore, "listDevices"> }): Record<string, DeviceTool> {
  return {
    device_volume: async (args, ctx) => {
      const req = parse(args);
      if (!req) return { error: "invalid_volume" };
      const target = resolveDevice(settings.listDevices(), args.device, ctx?.deviceId);
      if ("error" in target) return target;
      const r = await volume(target.device.mediaPlayer, req);
      if ("error" in r) return r;
      return { volume_pct: r.volumePct, muted: r.muted, device: target.device.name, ...(r.limited ? { limited: r.limited } : {}) };
    },
  };
}
