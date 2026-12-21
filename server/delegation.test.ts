import { describe, expect, it, vi } from "vitest";
import { createDelegationHandler, createTranscript, toolPath } from "./delegation.ts";

const call = (name: string, args: string, call_id = "c1") => ({
  type: "response.event",
  delegation_id: "d1",
  event: { type: "response.output_item.done", item: { type: "function_call", name, arguments: args, call_id } },
});

const approvalRequest = (args: string, id = "a1") => ({
  type: "response.event",
  delegation_id: "d1",
  event: { type: "response.output_item.done", item: { type: "mcp_approval_request", id, server_label: "m5", name: "artikel_hinzufuegen", arguments: args } },
});

function setup(
  callTool: (name: string, args: any) => Promise<unknown> = vi.fn(async () => ({ ok: true })),
  callApproval: (req: any) => Promise<{ approve: boolean; reason?: string }> = vi.fn(async () => ({ approve: true })),
) {
  const send = vi.fn();
  const onWorking = vi.fn();
  return { send, callTool, callApproval, onWorking, handle: createDelegationHandler(send, callTool, onWorking, callApproval) };
}

const output = (send: ReturnType<typeof vi.fn>) => JSON.parse(send.mock.calls[0]![0].item.output);

describe("createDelegationHandler: MCP-Freigaben", () => {
  it("fragt den Server mit geparsten Feldern und sendet die Antwort plus response.create", async () => {
    const t = setup();
    await t.handle(approvalRequest('{"name":"Milch"}'));
    expect(t.callApproval).toHaveBeenCalledWith({ server_label: "m5", name: "artikel_hinzufuegen", arguments: { name: "Milch" } });
    expect(t.send.mock.calls.map((c) => c[0])).toEqual([
      { type: "response.item.create", item: { type: "mcp_approval_response", approval_request_id: "a1", approve: true } },
      { type: "response.create" },
    ]);
  });

  it("reicht approve false mit reason durch", async () => {
    const t = setup(undefined, vi.fn(async () => ({ approve: false, reason: "not_confirmed" })));
    await t.handle(approvalRequest("{}"));
    expect(t.send.mock.calls[0]![0].item).toEqual({ type: "mcp_approval_response", approval_request_id: "a1", approve: false, reason: "not_confirmed" });
  });

  it("ungueltiges JSON -> approve false ohne Serveraufruf", async () => {
    const t = setup();
    await t.handle(approvalRequest("{kaputt"));
    expect(t.callApproval).not.toHaveBeenCalled();
    expect(t.send.mock.calls[0]![0].item).toMatchObject({ type: "mcp_approval_response", approval_request_id: "a1", approve: false });
    expect(t.send.mock.calls[1]![0]).toEqual({ type: "response.create" });
  });

  it("Netzfehler -> approve false", async () => {
    const t = setup(undefined, vi.fn(async () => { throw new Error("offline"); }));
    await t.handle(approvalRequest("{}"));
    expect(t.send.mock.calls[0]![0].item).toMatchObject({ type: "mcp_approval_response", approve: false });
  });

  it("mit offenem Function-Call kommt response.create erst nach beiden", async () => {
    let finishTool!: (v: unknown) => void;
    let finishApproval!: (v: { approve: boolean }) => void;
    const t = setup(
      vi.fn(() => new Promise((r) => (finishTool = r))),
      vi.fn(() => new Promise<{ approve: boolean }>((r) => (finishApproval = r))),
    );
    const a = t.handle(call("ha_get_state", "{}"));
    const b = t.handle(approvalRequest("{}"));
    await Promise.resolve();
    finishApproval({ approve: true });
    await b;
    expect(t.send.mock.calls.map((c) => c[0].type)).toEqual(["response.item.create"]);
    finishTool({ ok: true });
    await a;
    expect(t.send.mock.calls.map((c) => c[0].type)).toEqual(["response.item.create", "response.item.create", "response.create"]);
  });
});

describe("createDelegationHandler", () => {
  it("runs the function call, returns its output and resumes the backend", async () => {
    const t = setup();
    await t.handle(call("ha_get_state", '{"entity_id":"light.a"}'));
    expect(t.callTool).toHaveBeenCalledWith("ha_get_state", { entity_id: "light.a" });
    expect(t.send.mock.calls.map((c) => c[0])).toEqual([
      { type: "response.item.create", item: { type: "function_call_output", call_id: "c1", output: '{"ok":true}' } },
      { type: "response.create" },
    ]);
  });

  it("forwards MCP proxy tools m<id>_<tool> by name", async () => {
    const t = setup();
    await t.handle(call("m3_artikel_hinzufuegen", '{"name":"Milch"}'));
    expect(t.callTool).toHaveBeenCalledWith("m3_artikel_hinzufuegen", { name: "Milch" });
  });

  it("invalid arguments -> no callTool, error output and response.create", async () => {
    const t = setup();
    await t.handle(call("ha_get_state", "{kaputt"));
    expect(t.callTool).not.toHaveBeenCalled();
    expect(output(t.send)).toEqual({ error: "invalid_arguments" });
    expect(t.send.mock.calls[1]![0]).toEqual({ type: "response.create" });
  });

  it("callTool throws -> error output", async () => {
    const t = setup(vi.fn(async () => { throw new Error("boom"); }));
    await t.handle(call("ha_search", '{"query":"x"}'));
    expect(output(t.send)).toEqual({ error: "boom" });
    expect(t.send).toHaveBeenCalledTimes(2);
  });

  it.each(["../transcript", "transcript", "toString", "__proto__", "m3_../transcript", "foo"])("unknown tool %s -> no callTool, unknown_tool", async (name) => {
    const t = setup();
    await t.handle(call(name, "{}"));
    expect(t.callTool).not.toHaveBeenCalled();
    expect(output(t.send)).toEqual({ error: "unknown_tool" });
    expect(t.send.mock.calls[1]![0]).toEqual({ type: "response.create" });
  });

  it("overlapping calls: both outputs, then exactly one response.create; working ends", async () => {
    const pending: Record<string, (v: unknown) => void> = {};
    const t = setup(vi.fn((_name: string, args: any) => new Promise((r) => (pending[args.id] = r))));
    const nested = (type: string) => ({ type: "response.event", event: { type } });
    await t.handle({ type: "session.delegation.created" });
    const a = t.handle(call("ha_get_state", '{"id":"a"}', "c1"));
    const b = t.handle(call("ha_get_state", '{"id":"b"}', "c2"));
    await t.handle(nested("response.completed"));
    pending.b!(2);
    await b;
    pending.a!(1);
    await a;
    expect(t.send.mock.calls.map((c) => c[0].item?.call_id ?? c[0].type)).toEqual(["c2", "c1", "response.create"]);
    expect(t.onWorking).not.toHaveBeenCalledWith(false);
    await t.handle(nested("response.created"));
    await t.handle(nested("response.completed"));
    expect(t.onWorking).toHaveBeenLastCalledWith(false);
  });

  it("undefined result -> output null; unsent response.create is not awaited", async () => {
    const t = setup(vi.fn(async () => undefined));
    t.send.mockReturnValue(false); // Datenkanal zu
    await t.handle({ type: "session.delegation.created" });
    await t.handle(call("ha_search", "{}"));
    expect(t.send.mock.calls[0]![0].item.output).toBe("null");
    await t.handle({ type: "response.event", event: { type: "response.completed" } });
    expect(t.onWorking).toHaveBeenLastCalledWith(false);
  });

  it("ignores other events", async () => {
    const t = setup();
    for (const e of [
      { type: "session.input_transcript.delta", delta: "hi" },
      { type: "response.event", event: { type: "response.output_text.delta", delta: "x" } },
      { type: "response.event", event: { type: "response.output_item.done", item: { type: "message" } } },
      { type: "response.output_item.done", item: { type: "function_call", name: "ha_search", arguments: "{}", call_id: "c" } },
      null,
    ]) await t.handle(e);
    expect(t.send).not.toHaveBeenCalled();
    expect(t.callTool).not.toHaveBeenCalled();
  });

  it("working until no call is open and the backend has completed", async () => {
    const t = setup();
    const nested = (type: string) => ({ type: "response.event", event: { type } });
    await t.handle({ type: "session.delegation.created", delegation: { id: "d1", target: "responses" } });
    expect(t.onWorking).toHaveBeenLastCalledWith(true);
    await t.handle(nested("response.created"));
    await t.handle(call("ha_search", "{}"));
    await t.handle(nested("response.completed")); // first backend response ends after the function call
    expect(t.onWorking).not.toHaveBeenCalledWith(false); // resumed via response.create, still working
    await t.handle(nested("response.created"));
    await t.handle(nested("response.completed"));
    expect(t.onWorking).toHaveBeenLastCalledWith(false);
  });
});

describe("createTranscript", () => {
  it("accumulates deltas and emits final text on an end event", () => {
    const onText = vi.fn();
    const tr = createTranscript("session.input_transcript.delta", ["session.delegation.created"], onText);
    tr.handle({ type: "session.input_transcript.delta", delta: "Licht " });
    tr.handle({ type: "session.input_transcript.delta", delta: "an" });
    tr.handle({ type: "session.output_transcript.delta", delta: "nope" });
    tr.handle({ type: "session.delegation.created" });
    tr.handle({ type: "session.delegation.created" });
    expect(onText.mock.calls).toEqual([["Licht ", false], ["Licht an", false], ["Licht an", true]]);
  });

  it("end() flushes pending text once", () => {
    const onText = vi.fn();
    const tr = createTranscript("d", [], onText);
    tr.end();
    tr.handle({ type: "d", delta: " Ja " });
    tr.end();
    tr.end();
    expect(onText.mock.calls).toEqual([[" Ja ", false], ["Ja", true]]);
  });
});

describe("createDelegationHandler: Aufrufe messen", () => {
  const inner = (type: string, item: object) => ({ type: "response.event", delegation_id: "d1", event: { type, item } });
  function measured() {
    let t = 1000;
    const calls: { name: string; ms: number }[] = [];
    const callTool = vi.fn(async () => {
      t += 40;
      return { ok: true };
    });
    const handle = createDelegationHandler(vi.fn(), callTool, vi.fn(), vi.fn(async () => ({ approve: true })), (name, ms) => calls.push({ name, ms }), () => t);
    return { calls, handle, advance: (ms: number) => (t += ms) };
  }

  it("misst Function-Calls über ihre Ausführung", async () => {
    const m = measured();
    await m.handle(call("ha_search", "{}"));
    expect(m.calls).toEqual([{ name: "ha_search", ms: 40 }]);
  });

  it("misst Aufrufe, die OpenAI selbst ausführt, von added bis done", async () => {
    const m = measured();
    await m.handle(inner("response.output_item.added", { type: "mcp_list_tools", id: "l1", server_label: "m5" }));
    m.advance(300);
    await m.handle(inner("response.output_item.done", { type: "mcp_list_tools", id: "l1", server_label: "m5" }));
    await m.handle(inner("response.output_item.added", { type: "mcp_call", id: "x1", server_label: "m5", name: "einkauf_liste_lesen" }));
    await m.handle(inner("response.output_item.added", { type: "web_search_call", id: "w1" }));
    m.advance(700);
    await m.handle(inner("response.output_item.done", { type: "web_search_call", id: "w1" }));
    m.advance(500);
    await m.handle(inner("response.output_item.done", { type: "mcp_call", id: "x1", server_label: "m5", name: "einkauf_liste_lesen" }));
    expect(m.calls).toEqual([
      { name: "m5:list_tools", ms: 300 },
      { name: "web_search", ms: 700 },
      { name: "m5_einkauf_liste_lesen", ms: 1200 },
    ]);
  });

  it("kürzt Namen auf 200 Zeichen (Grenze der Mess-Route)", async () => {
    const m = measured();
    const item = { type: "mcp_call", id: "x1", server_label: "m5", name: "a".repeat(300) };
    await m.handle(inner("response.output_item.added", item));
    await m.handle(inner("response.output_item.done", item));
    expect(m.calls[0]!.name).toBe(`m5_${"a".repeat(197)}`);
  });

  it("meldet nichts für Nachrichten und für done ohne added", async () => {
    const m = measured();
    await m.handle(inner("response.output_item.added", { type: "message", id: "n1" }));
    await m.handle(inner("response.output_item.done", { type: "message", id: "n1" }));
    await m.handle(inner("response.output_item.done", { type: "mcp_call", id: "x9", server_label: "m5", name: "a" }));
    expect(m.calls).toEqual([]);
  });
});

describe("toolPath", () => {
  it("kennt die Timer-, Wecker- und Radio-Werkzeuge, sonst nichts", () => {
    for (const name of ["timer_set", "alarm_set", "schedule_list", "schedule_update", "schedule_delete", "radio_play", "radio_stop", "radio_status", "device_volume"]) {
      expect(toolPath(name)).toBe(`/api/tools/${name}`);
    }
    expect(toolPath("timer_set/../transcript")).toBeUndefined();
    expect(toolPath("unknown")).toBeUndefined();
    expect(toolPath("radio_volume")).toBeUndefined();
  });
});

describe("createDelegationHandler: Token-Verbrauch", () => {
  const done = (type: string, response: object) => ({ type: "response.event", delegation_id: "d1", event: { type, response } });
  function setupUsage() {
    const usage: object[] = [];
    const handle = createDelegationHandler(vi.fn(), vi.fn(), vi.fn(), vi.fn(async () => ({ approve: true })), undefined, undefined, (u) => usage.push(u));
    return { usage, handle };
  }

  it("meldet je abgeschlossener Backend-Antwort Eingabe-, Cache- und Ausgabe-Token", async () => {
    const u = setupUsage();
    await u.handle(done("response.completed", { id: "r1", usage: { input_tokens: 16167, input_tokens_details: { cached_tokens: 15966 }, output_tokens: 80 } }));
    await u.handle(done("response.incomplete", { id: "r2", usage: { input_tokens: 500, output_tokens: 7 } }));
    expect(u.usage).toEqual([
      { input: 16167, cached: 15966, output: 80 },
      { input: 500, cached: 0, output: 7 },
    ]);
  });

  it("meldet nichts ohne usage und nichts für andere Ereignisse", async () => {
    const u = setupUsage();
    await u.handle(done("response.failed", { id: "r1", usage: null }));
    await u.handle(done("response.created", { id: "r2", usage: { input_tokens: 5, output_tokens: 1 } }));
    expect(u.usage).toEqual([]);
  });
});

describe("createDelegationHandler: Dauer der Modell-Anfragen", () => {
  it("meldet je Anfrage die Dauer von response.created bis zu ihrem Ende, auch bei failed", async () => {
    let t = 0;
    const durations: number[] = [];
    const handle = createDelegationHandler(vi.fn(), vi.fn(), vi.fn(), vi.fn(async () => ({ approve: true })), undefined, () => t, undefined, (ms) => durations.push(ms));
    const ev = (type: string) => handle({ type: "response.event", event: { type } });
    t = 1000;
    await ev("response.created");
    t = 1600;
    await ev("response.completed");
    t = 2600;
    await ev("response.created");
    t = 3000;
    await ev("response.failed");
    expect(durations).toEqual([600, 400]);
  });
});
