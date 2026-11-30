import { Hono } from "hono";
import type { ConfirmationStore } from "../ha/guard.ts";
import type { SettingsStore } from "../settings/store.ts";

// JSON mit sortierten Objekt-Schlüsseln: gleiche Argumente in anderer Reihenfolge ergeben denselben Schlüssel
const canonical = (v: unknown) =>
  JSON.stringify(v ?? null, (_, x) =>
    x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x,
  );

/** Freigaben für Direkt-Server (mcp_approval_request) über dieselbe Ja-Bestätigung wie bei Function-Tools. */
export function approvalRoutes(settings: SettingsStore, store: ConfirmationStore): Hono {
  const pending = new Map<string, string>(); // Schlüssel -> action_id im ConfirmationStore

  return new Hono().post("/mcp/approval", async (c) => {
    const body = await c.req.json().catch(() => null);
    if (typeof body?.server_label !== "string" || typeof body?.name !== "string") return c.json({ error: "invalid_request" }, 400);
    const s = settings.listServers().find((x) => `m${x.id}` === body.server_label && x.enabled && x.mode === "direct");
    if (!s) return c.json({ approve: false, reason: "unknown_server" });

    const key = canonical([body.server_label, body.name, body.arguments]);
    const id = pending.get(key);
    const taken = id ? store.take(id) : undefined;
    if (taken && "run" in taken) {
      pending.delete(key);
      return c.json({ approve: true });
    }
    if (taken?.error === "not_confirmed") {
      if (id && !store.has(id)) pending.delete(key); // nach "nein" endgültig verworfen
      return c.json({ approve: false, reason: "not_confirmed" });
    }
    pending.delete(key); // unknown/expired: Eintrag ist tot

    // keine offene Freigabe (nie angelegt, abgelaufen oder durch ein anderes Ja verbraucht)
    const description = `${s.name}: ${body.name}`;
    pending.set(key, store.create({ description, run: async () => null }));
    return c.json({ approve: false, reason: `confirmation_required: ${description}. Frage den Nutzer. Stimmt er frisch zu, stelle denselben Aufruf erneut.` });
  });
}
