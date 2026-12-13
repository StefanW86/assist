import type { ConfirmationStore, PendingAction } from "../ha/guard.ts";
import type { Tool } from "../ha/routes.ts";
import type { ServerView, SettingsStore } from "../settings/store.ts";
import { createMcpClient, type McpClient, type McpTool } from "./client.ts";

const CONNECT_TIMEOUT_MS = 3000;
const CALL_TIMEOUT_MS = 15000;
const TOOL_NAME = /^[A-Za-z0-9_-]+$/;
const MAX_NAME = 64; // OpenAI limit for function names

const fnName = (s: ServerView, tool: string) => `m${s.id}_${tool}`;
const usable = (s: ServerView, t: McpTool) => TOOL_NAME.test(t.name) && fnName(s, t.name).length <= MAX_NAME;

function needsConfirmation(s: ServerView, t: McpTool): boolean {
  return s.confirm === "always" || (s.confirm === "writes" && t.annotations?.readOnlyHint !== true);
}

type Entry = { updatedAt: string; client: McpClient; tools?: McpTool[] };

/** Tools of proxy-mode MCP servers: loaded at session start, called as function m<id>_<tool>. */
export function createMcpProxy(settings: SettingsStore, store: ConfirmationStore) {
  const cache = new Map<number, Entry>(); // per server id; a changed updated_at means new url/token

  function entry(s: ServerView): Entry {
    const updatedAt = settings.getServerUpdatedAt(s.id) ?? "";
    let e = cache.get(s.id);
    if (e?.updatedAt !== updatedAt) {
      void e?.client.close();
      e = { updatedAt, client: createMcpClient(s.url, settings.getServerSecret(s.id) ?? undefined, { timeoutMs: CONNECT_TIMEOUT_MS, callTimeoutMs: CALL_TIMEOUT_MS }) };
      cache.set(s.id, e);
    }
    return e;
  }

  async function listTools(s: ServerView): Promise<McpTool[]> {
    const e = entry(s);
    e.tools = await e.client.listTools();
    return e.tools;
  }

  async function loadSession() {
    const all = settings.listServers();
    for (const [id, e] of cache) {
      if (!all.some((s) => s.id === id)) {
        void e.client.close();
        cache.delete(id);
      }
    }
    const enabled = all.filter((s) => s.enabled);
    const lists = await Promise.all(enabled.map((s) => (s.mode === "proxy" ? listTools(s).catch(() => null) : [])));
    // Nachladbar (tool_search): Je Anfrage geht nur die Server-Beschreibung mit, das Schema erst nach der Suche.
    const spaces = enabled.flatMap((s, i) => {
      const fns = (lists[i] ?? []).flatMap((t) => {
        if (!usable(s, t)) {
          console.warn(`MCP-Tool ausgelassen (Name ungültig oder zu lang): ${s.name} / ${t.name}`);
          return [];
        }
        return [{ type: "function", strict: false, name: fnName(s, t.name), description: t.description, parameters: t.inputSchema, defer_loading: true }];
      });
      return fns.length ? [{ type: "namespace", name: `m${s.id}`, description: `${s.name}: ${s.description}`, tools: fns }] : [];
    });
    const tools: object[] = spaces.length ? [{ type: "tool_search" }, ...spaces] : [];
    return {
      servers: enabled.filter((_, i) => lists[i]),
      tools,
      unreachable: enabled.filter((_, i) => !lists[i]).map((s) => s.name),
    };
  }

  function lookup(name: string): Tool | undefined {
    const m = /^m(\d+)_(.+)$/.exec(name);
    const s = m ? settings.listServers().find((x) => x.id === Number(m[1])) : undefined;
    if (!m || !s?.enabled || s.mode !== "proxy") return undefined;
    return async (args) => {
      const e = entry(s);
      const tool = (e.tools ?? (await listTools(s))).find((t) => t.name === m[2] && usable(s, t));
      if (!tool) return { error: "unknown_tool" };
      const action: PendingAction = { description: `${s.name}: ${tool.name}`, run: () => e.client.callTool(tool.name, args) };
      if (needsConfirmation(s, tool)) return { status: "confirmation_required", action_id: store.create(action), description: action.description };
      return { status: "done", result: await action.run() };
    };
  }

  return { loadSession, lookup };
}
