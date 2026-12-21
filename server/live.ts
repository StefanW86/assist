// OpenAI Live (gpt-live-1), geprueft am 2026-10-29:
// - https://developers.openai.com/api/docs/guides/voice-webrtc?api=live
// - https://developers.openai.com/api/docs/guides/live-prompting
// - https://developers.openai.com/api/docs/guides/live-delegation
// - https://developers.openai.com/api/docs/models/gpt-live-1
// Befund:
// - Installiertes openai-SDK (7.45.1) hat client.live.create({ session, transport: { type: "webrtc", sdp } })
//   -> POST /v1/live/sessions, Antwort { session: { id }, transport: { type: "webrtc", sdp } } (HTTP 201).
// - Prompt-Feld: session.instructions (Frontend). Backend-Prompt: session.delegation.responses.instructions.
// - Stimme: session.audio.output.voice (Default "marin", nach Start unveraenderlich) - hier nicht gesetzt.
// - Kein Sprachfeld; Sprache wird im Prompt festgelegt. audio.format bei WebRTC weglassen.
// - Delegation: { type: "responses", responses: { model, instructions, tools, tool_choice } };
//   Web-Suche: { type: "web_search" }; Function-Tools: { type: "function", name, description, parameters }.
// - Function-Calls fuehrt die Anwendung aus: Der Browser bekommt response.event-Umschlaege
//   (response.output_item.done), sendet response.item.create (function_call_output) und dann response.create.
import OpenAI from "openai";
import type { BackendEffort } from "./settings/validate.ts";
import type { ServerView, SettingsStore } from "./settings/store.ts";
import { BACKEND_PROMPT, BACKEND_SERVICES_HINT, HA_TOOL_DEFS, nowLine, type PromptServer, VOICE_SERVICES_HINT, voicePrompt, withAdditions } from "./prompt.ts";
import { RADIO_TOOL_DEFS } from "./radio/tools.ts";
import { VOLUME_TOOL_DEFS } from "./volume/tools.ts";
import { SCHEDULE_TOOL_DEFS } from "./schedule/tools.ts";

export interface LiveClient {
  create(session: object, sdp: string): Promise<{ id: string; sdp: string }>;
}

// Direkt-Server spricht OpenAI selbst an (MCP-Tool in der Delegation), daher braucht es hier deren Token.
export type SessionServer = PromptServer & Partial<Pick<ServerView, "id" | "url" | "mode" | "confirm">> & { token?: string | null };
export type SessionExtras = { model: string; backendModel: string; backendEffort: BackendEffort; promptAddition: string; servers: SessionServer[]; tools?: object[]; voiceHint?: string; now?: number };

const APPROVAL = { never: "never", always: "always", writes: { never: { read_only: true } } };

function mcpTool(s: SessionServer): object {
  return {
    type: "mcp",
    server_label: `m${s.id}`,
    server_url: s.url,
    server_description: s.description,
    ...(s.token ? { headers: { Authorization: `Bearer ${s.token}` } } : {}),
    require_approval: APPROVAL[s.confirm!],
  };
}

export function buildSessionConfig(extras: SessionExtras): object {
  return {
    model: extras.model,
    instructions: withAdditions(extras.voiceHint ? `${voicePrompt(extras.model)}\n\n${extras.voiceHint}` : voicePrompt(extras.model), VOICE_SERVICES_HINT, extras),
    delegation: {
      type: "responses",
      responses: {
        model: extras.backendModel,
        reasoning: { effort: extras.backendEffort },
        parallel_tool_calls: true,
        instructions: `${nowLine(extras.now ?? Date.now())}\n\n${withAdditions(BACKEND_PROMPT, BACKEND_SERVICES_HINT, extras)}`,
        tools: [{ type: "web_search" }, ...HA_TOOL_DEFS, ...SCHEDULE_TOOL_DEFS, ...RADIO_TOOL_DEFS, ...VOLUME_TOOL_DEFS, ...(extras.tools ?? []), ...extras.servers.filter((s) => s.mode === "direct").map(mcpTool)],
        tool_choice: "auto",
      },
    },
  };
}

/** Sitzung aus den Einstellungen und dem Ergebnis von `loadSession` (Browser und Gerät). */
export function sessionFromSettings(settings: SettingsStore, loaded: { servers: ServerView[]; tools: object[] }, extras: { voiceHint?: string; now?: number } = {}): object {
  const servers = loaded.servers.map((s) => ({ ...s, token: settings.getServerSecret(s.id) }));
  const { model, backendModel, backendEffort } = settings.getLive();
  return buildSessionConfig({ model, backendModel, backendEffort, promptAddition: settings.getPrompt(), servers, tools: loaded.tools, ...extras });
}

export function createLiveClient(apiKey: string): LiveClient {
  const client = new OpenAI({ apiKey });
  return {
    async create(session, sdp) {
      const res = await client.live.create({ session: session as never, transport: { type: "webrtc", sdp } });
      return { id: res.session.id, sdp: res.transport.sdp };
    },
  };
}
