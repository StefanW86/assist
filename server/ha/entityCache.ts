export type CachedEntity = { entity_id: string; friendly_name: string; domain: string; area: string };

const TTL_MS = 10 * 60_000;

/** Entitätenlisten je Domain, kurz im Speicher; Zustände gehören nicht hinein. */
export function createEntityCache(now: () => number) {
  const lists = new Map<string, { at: number; entities: CachedEntity[] }>();
  return {
    get(domain: string): CachedEntity[] | undefined {
      const hit = lists.get(domain);
      return hit && now() - hit.at <= TTL_MS ? hit.entities : undefined;
    },
    set(domain: string, entities: CachedEntity[]) {
      lists.set(domain, { at: now(), entities });
    },
    drop(domain: string) {
      lists.delete(domain);
    },
  };
}
