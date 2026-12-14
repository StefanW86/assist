import type { McpClient } from "../mcp/client.ts";

export type PlayerState = { state: string; volumePct: number | null; muted: boolean };

/** HA-Zugriff auf Media Player über ha-mcp. */
export function mediaPlayer(ha: Pick<McpClient, "callTool">) {
  return {
    /** Ruft einen `media_player`-Dienst; false bei jedem Fehler. */
    call: async (entity: string, service: string, data?: object) => {
      try {
        const res = (await ha.callTool("ha_call_service", { domain: "media_player", service, entity_id: entity, ...(data ? { data } : {}) })) as { success?: boolean; error?: unknown } | null;
        return res != null && res.success !== false && !res.error;
      } catch {
        return false;
      }
    },
    /** Zustand; null, wenn HA nicht lesbar oder der Player `unavailable`/`unknown` ist. */
    state: async (entity: string): Promise<PlayerState | null> => {
      try {
        const raw = (await ha.callTool("ha_get_state", { entity_id: entity })) as { data?: unknown } | null;
        const rec = (raw && typeof raw === "object" && "data" in raw ? raw.data : raw) as { state?: string; attributes?: { volume_level?: number; is_volume_muted?: boolean } } | null;
        if (!rec || typeof rec.state !== "string" || rec.state === "unavailable" || rec.state === "unknown") return null;
        const level = rec.attributes?.volume_level;
        return { state: rec.state, volumePct: typeof level === "number" ? Math.round(level * 100) : null, muted: rec.attributes?.is_volume_muted === true };
      } catch {
        return null;
      }
    },
  };
}
