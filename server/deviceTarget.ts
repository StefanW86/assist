export type TargetDevice = { id: number; name: string };
export type DeviceError = { error: "device_required" | "unknown_device"; devices: string[] };

/** Zielgerät: genannter Name (ohne Beachtung der Großschreibung), sonst das sprechende, sonst das einzige Gerät. */
export function resolveDevice<T extends TargetDevice>(devices: T[], name: unknown, speakingId?: number): { device: T } | DeviceError {
  const names = devices.map((d) => d.name);
  if (name !== undefined && name !== null && name !== "") {
    const wanted = String(name).toLowerCase();
    const device = devices.find((d) => d.name.toLowerCase() === wanted);
    return device ? { device } : { error: "unknown_device", devices: names };
  }
  const device = devices.find((d) => d.id === speakingId) ?? (devices.length === 1 ? devices[0] : undefined);
  return device ? { device } : { error: "device_required", devices: names };
}

export type ToolContext = { deviceId?: number };
export type DeviceTool = (args: Record<string, unknown>, ctx?: ToolContext) => Promise<unknown>;

export const DEVICE_PARAM = { type: "string", description: "Name des Geräts (Raum). Nur senden, wenn der Nutzer einen Raum nennt." };

/** Responses-Function-Tool; `strict: false`, weil Argumente frei vom Modell kommen. */
export const functionTool = (name: string, description: string, properties: object, required: string[] = []) => ({
  type: "function",
  strict: false,
  name,
  description,
  parameters: { type: "object", properties, required, additionalProperties: false },
});
