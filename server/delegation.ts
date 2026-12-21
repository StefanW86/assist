// Event-Namen laut https://developers.openai.com/api/docs/guides/live-delegation
// und https://developers.openai.com/api/docs/guides/live-conversations (geprueft 2026-10-29).
/** Token einer Backend-Antwort; `cached` ist der Teil von `input` aus dem Prompt-Cache. */
export type Usage = { input: number; cached: number; output: number };
export type BackendUsage = Usage & { requests: number };

/** Summiert den Verbrauch einer Backend-Antwort in die Runde. */
export function addUsage(round: { backend?: BackendUsage }, u: Usage): void {
  const b = (round.backend ??= { requests: 0, input: 0, cached: 0, output: 0 });
  b.requests++;
  b.input += u.input;
  b.cached += u.cached;
  b.output += u.output;
}

export const DELEGATION_CREATED = "session.delegation.created";
export const RESPONSE_EVENT = "response.event"; // Umschlag, inneres Event in `event`
// item: { type: "function_call", name, arguments, call_id } oder { type: "mcp_approval_request", id, server_label, name, arguments }
export const OUTPUT_ITEM_DONE = "response.output_item.done";
export const OUTPUT_ITEM_ADDED = "response.output_item.added";
export const BACKEND_STARTED = "response.created";
// Doku nennt kein eigenes "Delegation fertig"-Event; das Backend-Response-Ende ist das Signal.
export const BACKEND_DONE = ["response.completed", "response.failed", "response.incomplete", "response.cancelled"];
export const INPUT_TRANSCRIPT_DELTA = "session.input_transcript.delta";
export const OUTPUT_TRANSCRIPT_DELTA = "session.output_transcript.delta";
export const SESSION_CLOSED = "session.closed";

// Fester Satz bzw. enges Muster: ein vom Modell gewaehlter Name wie "../transcript" darf nie zu einem anderen Endpunkt werden.
const TOOLS = new Set([
  "ha_search",
  "ha_get_state",
  "ha_call_service",
  "confirm_action",
  "timer_set",
  "alarm_set",
  "schedule_list",
  "schedule_update",
  "schedule_delete",
  "radio_play",
  "radio_stop",
  "radio_status",
  "device_volume",
]);
const MCP_TOOL = /^m\d+_[A-Za-z0-9_-]+$/;

/** Server-Endpunkt eines Function-Calls; undefined bei unbekanntem Tool. */
export function toolPath(name: string): string | undefined {
  if (TOOLS.has(name)) return `/api/tools/${name}`;
  if (MCP_TOOL.test(name)) return `/api/mcp/tools/${encodeURIComponent(name)}`;
}

export type ApprovalRequest = { server_label: string; name: string; arguments: unknown };
export type ApprovalResult = { approve: boolean; reason?: string };

/** Name eines Aufrufs, den OpenAI selbst ausführt (Direkt-MCP, Web-Suche); undefined für alles andere. */
function hostedCallName(item: any): string | undefined {
  if (item?.type === "mcp_call") return `${item.server_label}_${item.name}`;
  if (item?.type === "mcp_list_tools") return `${item.server_label}:list_tools`;
  if (item?.type === "web_search_call") return "web_search";
}

export function createDelegationHandler(
  send: (msg: object) => unknown,
  callTool: (name: string, args: unknown) => Promise<unknown>,
  onWorking: (active: boolean) => void,
  callApproval: (req: ApprovalRequest) => Promise<ApprovalResult>,
  onCall: (name: string, ms: number) => void = () => {},
  now: () => number = Date.now,
  onUsage: (usage: Usage) => void = () => {},
  onBackendMs: (ms: number) => void = () => {},
): (event: any) => Promise<void> {
  const hostedSince = new Map<string, number>();
  let open = 0;
  let backend = false;
  let backendSince: number | null = null;
  let resumes = 0; // gesendete response.create ohne zugehoeriges response.created
  const settle = () => {
    if (open === 0 && resumes === 0 && !backend) onWorking(false);
  };

  async function run(item: any): Promise<unknown> {
    if (!toolPath(item.name)) return { error: "unknown_tool" };
    let args: unknown;
    try {
      args = JSON.parse(item.arguments);
    } catch {
      return { error: "invalid_arguments" };
    }
    try {
      return await callTool(item.name, args);
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }

  // Fail closed: ungueltige Argumente oder Netzfehler lehnen ab
  async function approve(item: any): Promise<ApprovalResult> {
    try {
      const { approve, reason } = await callApproval({ server_label: item.server_label, name: item.name, arguments: JSON.parse(item.arguments) });
      return { approve: approve === true, ...(reason ? { reason } : {}) };
    } catch {
      return { approve: false };
    }
  }

  async function answer(item: any): Promise<object> {
    if (item.type === "mcp_approval_request") return { type: "mcp_approval_response", approval_request_id: item.id, ...(await approve(item)) };
    return { type: "function_call_output", call_id: item.call_id, output: JSON.stringify((await run(item)) ?? null) };
  }

  return async (event) => {
    if (event?.type === DELEGATION_CREATED) {
      backend = true;
      onWorking(true);
      return;
    }
    if (event?.type !== RESPONSE_EVENT) return;
    const inner = event.event;
    if (inner?.type === BACKEND_STARTED) {
      backend = true;
      backendSince = now();
      resumes = Math.max(0, resumes - 1);
    }
    if (BACKEND_DONE.includes(inner?.type)) {
      const u = inner.response?.usage;
      if (u) onUsage({ input: u.input_tokens ?? 0, cached: u.input_tokens_details?.cached_tokens ?? 0, output: u.output_tokens ?? 0 });
      if (backendSince !== null) onBackendMs(now() - backendSince);
      backendSince = null;
      backend = false;
      settle();
    }
    const item = inner?.item;
    const hosted = hostedCallName(item);
    if (hosted && inner.type === OUTPUT_ITEM_ADDED) hostedSince.set(item.id, now());
    if (hosted && inner.type === OUTPUT_ITEM_DONE && hostedSince.has(item.id)) {
      onCall(hosted.slice(0, 200), now() - hostedSince.get(item.id)!); // Grenze der Mess-Route
      hostedSince.delete(item.id);
    }
    if (inner?.type !== OUTPUT_ITEM_DONE || (item?.type !== "function_call" && item?.type !== "mcp_approval_request")) return;
    open++;
    const t0 = now();
    const reply = await answer(item); // answer wirft nie
    if (item.type === "function_call") onCall(item.name, now() - t0);
    open--;
    try {
      send({ type: "response.item.create", item: reply });
      // Bei parallelen Aufrufen erst fortsetzen, wenn alle Ergebnisse zurueck sind; false = nicht gesendet
      if (open === 0 && send({ type: "response.create" }) !== false) resumes++;
    } finally {
      settle();
    }
  };
}

// Die Doku kennt kein "Transkript final"-Event (nur Deltas ohne Item-ID): eine Aeusserung gilt als
// abgeschlossen, sobald eines der `ends`-Events kommt oder end() aufgerufen wird.
export function createTranscript(delta: string, ends: string[], onText: (text: string, final: boolean) => void) {
  let text = "";
  const end = () => {
    const t = text.trim();
    text = "";
    if (t) onText(t, true);
  };
  return {
    handle(event: any) {
      if (event?.type === delta && typeof event.delta === "string") {
        text += event.delta;
        onText(text, false);
      } else if (ends.includes(event?.type)) end();
    },
    end,
  };
}
