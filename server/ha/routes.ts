import type { Config } from "../config.ts";
import type { McpClient } from "../mcp/client.ts";
import { createEntityCache, type CachedEntity } from "./entityCache.ts";
import { needsConfirmation, type ConfirmationStore, type PendingAction } from "./guard.ts";

type Args = Record<string, unknown>;
export type Tool = (args: Args) => Promise<unknown>;
type EntityRecord = { entity_id: string; state?: unknown; attributes?: { device_class?: string; friendly_name?: string } };

// Keys that would retarget a service call away from the checked entity_id.
const TARGET_KEYS = ["entity_id", "device_id", "area_id", "floor_id", "label_id", "target", "entities"];

const HA_GENERIC_SERVICES = ["turn_on", "turn_off", "toggle"];

const fail = (msg: string): never => {
  throw new Error(msg);
};

const str = (v: unknown, name: string): string => (typeof v === "string" && v ? v : fail(`invalid_${name}`));

function entityId(v: unknown): string {
  if (Array.isArray(v) || (typeof v === "string" && /[\s,]/.test(v))) fail("single_entity_only");
  return str(v, "entity_id");
}

/** Function-Tools für Home Assistant; die Freigabe läuft über den ConfirmationStore. */
export function haTools(ha: Pick<McpClient, "callTool">, config: Config, store: ConfirmationStore, now: () => number = Date.now): Record<string, Tool> {
  const cache = createEntityCache(now);
  const allowed = (id: string) => !config.haEntityAllowlist || config.haEntityAllowlist.includes(id);

  async function getState(id: string): Promise<EntityRecord> {
    if (!allowed(id)) fail("entity_not_allowed");
    const raw = (await ha.callTool("ha_get_state", { entity_id: id })) as { data?: unknown } | null;
    const rec = (raw && typeof raw === "object" && "data" in raw ? raw.data : raw) as EntityRecord | null;
    if (!rec || typeof rec !== "object" || rec.entity_id !== id) fail("entity_not_found");
    return rec!;
  }

  const tools: Record<string, Tool> = {
    async ha_search(args) {
      const domain = args.domain == null ? undefined : str(args.domain, "domain");
      // nur mit domain darf query fehlen: dann listet ha-mcp alle Entitaeten der Domain
      const query = domain && args.query == null ? undefined : str(args.query, "query");
      const search = async (q?: string) => {
        const res = (await ha.callTool("ha_search", {
          ...(q ? { query: q } : {}),
          // domain_filter laesst ha-mcp zusaetzlich die Konfigurationssuche ueberspringen
          ...(domain ? { domain_filter: domain } : {}),
          limit: 50,
          result_fields: ["entity_id", "friendly_name", "domain", "state", "area"],
          fields: ["entities"],
          // ha-mcp durchsucht sonst auch alle Automations-/Skript-Konfigurationen (seriell, >15 s); wir brauchen nur Entitaeten
          config_time_budget: 0.001,
        })) as { entities?: { entity_id: string }[] } | null;
        return (res?.entities ?? []).filter((e) => allowed(e.entity_id));
      };
      if (!domain) return search(query);

      let list = cache.get(domain);
      if (!list) {
        const res = (await ha.callTool("ha_search", {
          domain_filter: domain,
          limit: 200,
          result_fields: ["entity_id", "friendly_name", "domain", "area"],
          fields: ["entities", "entity_has_more"],
          config_time_budget: 0.001,
        })) as { entities?: CachedEntity[]; entity_has_more?: boolean } | null;
        if (!Array.isArray(res?.entities) || res.entity_has_more) return search(query);
        list = res.entities;
        cache.set(domain, list);
      }
      const q = query?.toLowerCase();
      const hits = q ? list.filter((e) => `${e.friendly_name} ${e.entity_id}`.toLowerCase().includes(q)) : list;
      if (q && !hits.length) return search(query);

      const shown = hits.filter((e) => allowed(e.entity_id)).slice(0, 50);
      if (!shown.length) return [];
      const res = (await ha.callTool("ha_get_state", { entity_id: shown.map((e) => e.entity_id), fields: ["state"] })) as {
        data?: { states?: Record<string, { state: unknown }> };
      } | null;
      const states = res?.data?.states;
      if (!states || typeof states !== "object") {
        cache.drop(domain);
        return fail("invalid_state_response");
      }
      const found = shown.filter((e) => e.entity_id in states);
      if (found.length < shown.length) cache.drop(domain);
      return found.map((e) => ({ ...e, state: states[e.entity_id].state }));
    },

    ha_get_state: (args) => getState(entityId(args.entity_id)),

    async ha_call_service(args) {
      const domain = str(args.domain, "domain");
      const service = str(args.service, "service");
      const entity_id = entityId(args.entity_id);
      const data = args.data;
      if (data !== undefined && (data === null || typeof data !== "object" || Array.isArray(data))) fail("invalid_data");
      if (data && TARGET_KEYS.some((k) => k in (data as object))) fail("targeting_in_data_not_allowed");
      // e.g. script.open_door with a harmless light as entity_id would bypass the guard
      // homeassistant.stop/restart and update.install would hit the whole system, not the entity
      if (domain === "update" || (domain === "homeassistant" && !HA_GENERIC_SERVICES.includes(service))) fail("service_not_allowed");
      if (domain !== entity_id.split(".")[0] && domain !== "homeassistant") fail("domain_mismatch");

      const rec = await getState(entity_id);
      const name = rec.attributes?.friendly_name ?? entity_id;
      const action: PendingAction = {
        description: `${name}: ${domain}.${service}`,
        run: () => ha.callTool("ha_call_service", { domain, service, entity_id, ...(data ? { data } : {}) }),
      };
      if (needsConfirmation(rec, config.haConfirmEntities)) {
        return { status: "confirmation_required", action_id: store.create(action), description: action.description };
      }
      return { status: "done", result: await action.run() };
    },

    async confirm_action(args) {
      const res = store.take(str(args.action_id, "action_id"));
      if ("error" in res) return res;
      await res.run();
      return { status: "done" };
    },
  };

  return tools;
}
