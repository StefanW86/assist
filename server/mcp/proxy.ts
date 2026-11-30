import { Hono } from "hono";
import type { ConfirmationStore, PendingAction } from "../ha/guard.ts";
import { type Tool, toolHandler } from "../ha/routes.ts";
import type { ServerView, SettingsStore } from "../settings/store.ts";
import { createMcpClient, type McpClient, type McpTool } from "./client.ts";

const LIST_TIMEOUT_MS = 3000;
const TOOL_NAME = /^[A-Za-z0-9_-]+$/;
const MAX_NAME = 64; // OpenAI limit for function names

const fnName = (s: ServerView, tool: string) => `m${s.id}_${tool}`;
const usable = (s: ServerView, t: McpTool) => TOOL_NAME.test(t.name) && fnName(s, t.name).length <= MAX_NAME;

function needsConfirmation(s: ServerView, t: McpTool): boolean {
  return s.confirm === "always" || (s.confirm === "writes" && t.annotations?.readOnlyHint !== true);
}

type Entry = { updatedAt: string; client: McpClient; tools?: McpTool[] };

/** Tools of proxy-mode MCP servers: loaded at session start, called via POST /api/mcp/tools/m<id>_<tool>. */
export function createMcpProxy(settings: SettingsStore, store: ConfirmationStore) {
  const cache = new Map<number, Entry>(); // per server id; a changed updated_at means new url/token

  function entry(s: ServerView): Entry {
    const updatedAt = settings.getServerUpdatedAt(s.id) ?? "";
    let e = cache.get(s.id);
    if (e?.updatedAt !== updatedAt) {
      void e?.client.close();
      e = { updatedAt, client: createMcpClient(s.url, settings.getServerSecret(s.id) ?? undefined) };
      cache.set(s.id, e);
    }
    return e;
  }

  async function listTools(s: ServerView): Promise<McpTool[]> {
    const e = entry(s);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timeout")), LIST_TIMEOUT_MS)));
    try {
      e.tools = await Promise.race([e.client.listTools(), timeout]);
      return e.tools;
    } finally {
      clearTimeout(timer);
    }
  }

  async function loadSession() {
    const enabled = settings.listServers().filter((s) => s.enabled);
    const lists = await Promise.all(enabled.map((s) => (s.mode === "proxy" ? listTools(s).catch(() => null) : [])));
    const tools = enabled.flatMap((s, i) =>
      (lists[i] ?? []).flatMap((t) => {
        if (!usable(s, t)) {
          console.warn(`MCP-Tool ausgelassen (Name ungültig oder zu lang): ${s.name} / ${t.name}`);
          return [];
        }
        return [{ type: "function", strict: false, name: fnName(s, t.name), description: t.description, parameters: t.inputSchema }];
      }),
    );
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

  return { loadSession, routes: new Hono().post("/mcp/tools/:name", toolHandler(lookup)) };
}
