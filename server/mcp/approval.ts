import type { ConfirmationStore } from "../ha/guard.ts";
import type { SettingsStore } from "../settings/store.ts";

// JSON mit sortierten Objekt-Schlüsseln: gleiche Argumente in anderer Reihenfolge ergeben denselben Schlüssel
const canonical = (v: unknown) =>
  JSON.stringify(v ?? null, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x,
  );

export type Approval = { approve: boolean; reason?: string };

/** Freigaben für Direkt-Server (mcp_approval_request) über dieselbe Ja-Bestätigung wie bei Function-Tools. */
export function createApproval(settings: SettingsStore, store: ConfirmationStore) {
  const pending = new Map<string, string>(); // Schlüssel -> action_id im ConfirmationStore

  return (req: { server_label: string; name: string; arguments?: unknown }): Approval => {
    const s = settings.listServers().find((x) => `m${x.id}` === req.server_label && x.enabled && x.mode === "direct");
    if (!s) return { approve: false, reason: "unknown_server" };

    const key = canonical([req.server_label, req.name, req.arguments]);
    const id = pending.get(key);
    const taken = id ? store.take(id) : undefined;
    if (taken && "run" in taken) {
      pending.delete(key);
      return { approve: true };
    }
    if (taken?.error === "not_confirmed") {
      if (id && !store.has(id)) pending.delete(key); // nach "nein" endgültig verworfen
      return { approve: false, reason: "not_confirmed" };
    }
    pending.delete(key); // unknown/expired: Eintrag ist tot

    // keine offene Freigabe (nie angelegt, abgelaufen oder durch ein anderes Ja verbraucht)
    const description = `${s.name}: ${req.name}`;
    pending.set(key, store.create({ description, run: async () => null }));
    return { approve: false, reason: `confirmation_required: ${description}. Frage den Nutzer. Stimmt er frisch zu, stelle denselben Aufruf erneut.` };
  };
}
