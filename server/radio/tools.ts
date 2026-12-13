import { DEVICE_PARAM, type DeviceTool, functionTool, resolveDevice } from "../deviceTarget.ts";
import type { SettingsStore } from "../settings/store.ts";
import type { Radio } from "./radio.ts";

export const RADIO_TOOL_DEFS = [
  functionTool("radio_play", "Spielt einen Radiosender am Gerät.", { station: { type: "string", description: "Sendername, z. B. WDR 2" }, device: DEVICE_PARAM }, ["station"]),
  functionTool("radio_stop", "Stoppt das Radio am Gerät.", { device: DEVICE_PARAM }),
  functionTool("radio_status", "Liefert Zustand, Sender und Lautstärke des Radios am Gerät.", { device: DEVICE_PARAM }),
  functionTool("radio_volume", "Stellt die Radio-Lautstärke am Gerät ein.", { volume_pct: { type: "integer", description: "Lautstärke 0 bis 100 Prozent" }, device: DEVICE_PARAM }, ["volume_pct"]),
];

export function radioTools({ radio, settings }: { radio: Radio; settings: Pick<SettingsStore, "listDevices"> }): Record<string, DeviceTool> {
  const onDevice =
    (run: (deviceId: number, args: Record<string, unknown>) => ReturnType<Radio["status"]>, shape: (r: Exclude<Awaited<ReturnType<Radio["status"]>>, { error: string }>, device: string) => object): DeviceTool =>
    async (args, ctx) => {
      const target = resolveDevice(settings.listDevices(), args.device, ctx?.deviceId);
      if ("error" in target) return target;
      const r = await run(target.device.id, args);
      return "error" in r ? r : shape(r, target.device.name);
    };
  const status = (r: { state: string; station: string | null; volumePct: number | null }, device: string) => ({ state: r.state, station: r.station, volume_pct: r.volumePct, device });

  return {
    radio_play: onDevice((id, args) => radio.play(id, { station: String(args.station ?? "") }), (r, device) => ({ status: "done", station: r.station, device })),
    radio_stop: onDevice((id) => radio.stop(id), status),
    radio_status: onDevice((id) => radio.status(id), status),
    radio_volume: onDevice((id, args) => radio.setVolume(id, args.volume_pct as number), status),
  };
}
