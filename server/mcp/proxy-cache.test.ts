import { describe, expect, it, vi } from "vitest";
import { ConfirmationStore } from "../ha/guard.ts";
import { openSettingsStore } from "../settings/store.ts";

const closed: string[] = [];
vi.mock("./client.ts", () => ({
  createMcpClient: (url: string) => ({ listTools: async () => [], callTool: async () => null, close: async () => void closed.push(url) }),
}));

const { createMcpProxy } = await import("./proxy.ts");

describe("Client-Cache des Proxys", () => {
  it("schliesst den Client eines geloeschten Servers beim naechsten loadSession", async () => {
    const settings = openSettingsStore(":memory:", "ab".repeat(32));
    const base = { description: "", confirm: "writes", enabled: true, mode: "proxy" } as const;
    settings.createServer({ ...base, name: "A", url: "https://a.example/mcp" });
    const gone = settings.createServer({ ...base, name: "B", url: "https://b.example/mcp" });
    const proxy = createMcpProxy(settings, new ConfirmationStore(() => 0));

    await proxy.loadSession();
    expect(closed).toEqual([]);
    settings.deleteServer(gone.id);
    await proxy.loadSession();
    expect(closed).toEqual(["https://b.example/mcp"]);
    await proxy.loadSession();
    expect(closed).toEqual(["https://b.example/mcp"]);
  });
});
