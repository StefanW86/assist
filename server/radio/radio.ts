import { mediaPlayer } from "../ha/mediaPlayer.ts";
import type { McpClient } from "../mcp/client.ts";
import type { SettingsStore } from "../settings/store.ts";
import { findStation, type Fetch } from "./stations.ts";

export type RadioError = "unknown_device" | "no_media_player" | "station_not_found" | "search_failed" | "ha_failed" | "invalid_volume";
export type RadioStatus = { state: "playing" | "idle" | "unavailable"; station: string | null; volumePct: number | null };
export type RadioResult = RadioStatus | { error: RadioError };

type Deps = { ha: Pick<McpClient, "callTool">; settings: Pick<SettingsStore, "listDevices" | "listFavorites">; fetch?: Fetch };

export type Radio = ReturnType<typeof createRadio>;

export function createRadio({ ha, settings, fetch: fetchFn }: Deps) {
  const lastStation = new Map<number, string>();

  const { call, state } = mediaPlayer(ha);

  const statusOf = async (deviceId: number, entity: string): Promise<RadioStatus> => {
    const rec = await state(entity);
    if (!rec) return { state: "unavailable", station: null, volumePct: null };
    const playing = rec.state === "playing";
    return { state: playing ? "playing" : "idle", station: playing ? (lastStation.get(deviceId) ?? null) : null, volumePct: rec.volumeLevel === null ? null : Math.round(rec.volumeLevel * 100) };
  };

  /** Löst das Gerät auf und führt `run` mit seinem Media Player aus. */
  const withPlayer = async (deviceId: number, run: (entity: string) => Promise<RadioResult>): Promise<RadioResult> => {
    const device = settings.listDevices().find((d) => d.id === deviceId);
    if (!device) return { error: "unknown_device" };
    if (!device.mediaPlayer) return { error: "no_media_player" };
    return run(device.mediaPlayer);
  };

  return {
    play: (deviceId: number, target: { station: string } | { favoriteId: number }) =>
      withPlayer(deviceId, async (entity) => {
        const favorites = settings.listFavorites();
        const station = "favoriteId" in target ? (favorites.find((f) => f.id === target.favoriteId) ?? { error: "station_not_found" as const }) : await findStation(target.station, favorites, fetchFn);
        if ("error" in station) return { error: station.error };
        if (!(await call(entity, "play_media", { media_content_id: station.url, media_content_type: "music" }))) return { error: "ha_failed" };
        lastStation.set(deviceId, station.name);
        // HA meldet direkt nach play_media oft noch nicht „playing“; nur die Lautstärke stammt aus dem gelesenen Zustand.
        const { volumePct } = await statusOf(deviceId, entity);
        return { state: "playing", station: station.name, volumePct };
      }),
    stop: (deviceId: number) =>
      withPlayer(deviceId, async (entity) => {
        if (!(await call(entity, "media_stop"))) return { error: "ha_failed" };
        lastStation.delete(deviceId);
        return statusOf(deviceId, entity);
      }),
    setVolume: (deviceId: number, pct: number) =>
      withPlayer(deviceId, async (entity) => {
        if (!Number.isFinite(pct) || pct < 0 || pct > 100) return { error: "invalid_volume" };
        return (await call(entity, "volume_set", { volume_level: pct / 100 })) ? statusOf(deviceId, entity) : { error: "ha_failed" };
      }),
    status: (deviceId: number) => withPlayer(deviceId, (entity) => statusOf(deviceId, entity)),
  };
}
