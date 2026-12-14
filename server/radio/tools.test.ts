import { afterEach, describe, expect, it, vi } from "vitest";
import { toolsEnv } from "../testing/toolsEnv.ts";

const envs: ReturnType<typeof toolsEnv>[] = [];
afterEach(() => envs.splice(0).forEach((e) => e.close()));

function setup(mediaPlayer: string | null) {
  const ha = {
    callTool: vi.fn(async (name: string, _args: Record<string, unknown>) =>
      name === "ha_get_state" ? { data: { state: "playing", attributes: { volume_level: 0.3 } } } : { success: true },
    ),
  };
  const env = toolsEnv({ devices: ["Küche", "Flur"], ha });
  envs.push(env);
  if (mediaPlayer) env.settings.updateDevice(env.ids["Küche"], { name: "Küche", enabled: true, mediaPlayer });
  env.settings.createFavorite({ name: "WDR 2", url: "http://wdr/2" });
  return { ...env, ha };
}

describe("Radio-Werkzeuge", () => {
  it("radio_play mit Gerätekontext startet den Sender am Gerät", async () => {
    const { tools, ids, ha } = setup("media_player.kueche");
    expect(await tools.callTool("radio_play", { station: "WDR 2" }, { deviceId: ids["Küche"] })).toEqual({ status: "done", station: "WDR 2", device: "Küche" });
    expect(ha.callTool).toHaveBeenCalledWith("ha_call_service", expect.objectContaining({ service: "play_media", entity_id: "media_player.kueche" }));
  });

  it("Fehler des Radio-Moduls kommen unverändert zurück", async () => {
    const { tools, ids } = setup("media_player.kueche");
    expect(await tools.callTool("radio_play", { station: "WDR 2" }, { deviceId: ids["Flur"] })).toEqual({ error: "no_media_player" });
  });

  it("Gerät ohne Name und Kontext: device_required", async () => {
    const { tools } = setup("media_player.kueche");
    expect(await tools.callTool("radio_status", {})).toEqual({ error: "device_required", devices: ["Flur", "Küche"] });
  });

  it("radio_volume, radio_status und radio_stop liefern den Zustand", async () => {
    const { tools, ids, ha } = setup("media_player.kueche");
    const ctx = { deviceId: ids["Küche"] };
    expect(await tools.callTool("radio_volume", { volume_pct: 30 }, ctx)).toEqual({ state: "playing", station: null, volume_pct: 30, device: "Küche" });
    expect(ha.callTool).toHaveBeenCalledWith("ha_call_service", expect.objectContaining({ service: "volume_set", data: { volume_level: 0.3 } }));
    expect(await tools.callTool("radio_status", { device: "Küche" })).toMatchObject({ state: "playing", volume_pct: 30 });
    expect(await tools.callTool("radio_stop", {}, ctx)).toMatchObject({ state: "playing", device: "Küche" });
    expect(ha.callTool).toHaveBeenCalledWith("ha_call_service", expect.objectContaining({ service: "media_stop" }));
  });
});
