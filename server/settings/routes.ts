import { Hono } from "hono";
import type { SettingsStore } from "./store.ts";
import { testConnection } from "../mcp/test-connection.ts";
import { parseHttpUrl, URL_ERROR, validatePrompt, validateServer } from "./validate.ts";

export function settingsRoutes(store: SettingsStore): Hono {
  const r = new Hono();
  const otherNames = (id?: number) => store.listServers().filter((s) => s.id !== id).map((s) => s.name);

  r.get("/settings", (c) => c.json({ prompt: store.getPrompt(), servers: store.listServers() }));

  r.put("/settings/prompt", async (c) => {
    const body = await c.req.json().catch(() => null);
    const error = validatePrompt(body?.prompt);
    if (error) return c.json({ errors: { prompt: error } }, 400);
    store.setPrompt(body.prompt);
    return c.body(null, 204);
  });

  r.post("/settings/servers", async (c) => {
    const res = validateServer(await c.req.json().catch(() => null), otherNames());
    if (!res.ok) return c.json({ errors: res.errors }, 400);
    return c.json(store.createServer(res.value), 201);
  });

  r.post("/settings/servers/test", async (c) => {
    const body = await c.req.json().catch(() => null);
    const url = parseHttpUrl(body?.url);
    if (!url) return c.json({ errors: { url: URL_ERROR } }, 400);
    const token =
      typeof body.token === "string" && body.token ? body.token : body.token === null ? undefined : (store.getServerSecret(Number(body.id)) ?? undefined);
    return c.json(await testConnection(url.href, token));
  });

  r.put("/settings/servers/:id", async (c) => {
    const id = Number(c.req.param("id"));
    if (!store.listServers().some((s) => s.id === id)) return c.body(null, 404);
    const res = validateServer(await c.req.json().catch(() => null), otherNames(id));
    if (!res.ok) return c.json({ errors: res.errors }, 400);
    return c.json(store.updateServer(id, res.value));
  });

  r.delete("/settings/servers/:id", (c) => c.body(null, store.deleteServer(Number(c.req.param("id"))) ? 204 : 404));

  return r;
}
