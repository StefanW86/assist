import { mediaPlayer } from "../ha/mediaPlayer.ts";
import type { McpClient } from "../mcp/client.ts";

export type VolumeRequest = { action: "get" } | { action: "set"; pct: number } | { action: "change"; steps: number };
export type VolumeError = "no_media_player" | "unavailable" | "volume_unknown" | "ha_failed";
export type VolumeResult = { volumePct: number; muted: boolean; limited?: "min" | "max" } | { error: VolumeError };

const STEP_PCT = 10;
// Per Sprache nie 0 %: das wäre am ReSpeaker stumm, und die Stimme wäre dann nicht mehr zu hören.
const MIN_PCT = 1;
const MAX_PCT = 100;

const clamp = (pct: number): { volumePct: number; limited?: "min" | "max" } =>
  pct < MIN_PCT ? { volumePct: MIN_PCT, limited: "min" } : pct > MAX_PCT ? { volumePct: MAX_PCT, limited: "max" } : { volumePct: pct };

export type Volume = ReturnType<typeof createVolume>;

/** Lautstärke des Media Players am Gerät lesen, setzen und schrittweise ändern. */
export function createVolume({ ha }: { ha: Pick<McpClient, "callTool"> }) {
  const { call, state } = mediaPlayer(ha);

  return async (entity: string | null, req: VolumeRequest): Promise<VolumeResult> => {
    if (!entity) return { error: "no_media_player" };
    const current = await state(entity);
    if (!current) return { error: "unavailable" };
    const currentPct = current.volumeLevel === null ? null : Math.round(current.volumeLevel * 100);
    if (req.action === "get") return currentPct === null ? { error: "volume_unknown" } : { volumePct: currentPct, muted: current.muted };
    if (req.action === "change" && currentPct === null) return { error: "volume_unknown" };
    if (req.action === "change" && currentPct! < MIN_PCT && req.steps < 0) return { volumePct: currentPct!, muted: current.muted, limited: "min" };

    const target = clamp(req.action === "set" ? req.pct : currentPct! + req.steps * STEP_PCT);
    if (!(await call(entity, "volume_set", { volume_level: target.volumePct / 100 }))) return { error: "ha_failed" };
    if (current.muted && !(await call(entity, "volume_mute", { is_volume_muted: false }))) return { error: "ha_failed" };
    // Den Zielwert melden statt neu zu lesen: HA meldet den neuen volume_level oft verzögert.
    return { ...target, muted: false };
  };
}
