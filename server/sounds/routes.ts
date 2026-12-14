import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { MIME } from "./format.ts";
import type { SoundStore } from "./store.ts";

export function soundRoutes(sounds: SoundStore): Hono {
  const r = new Hono();

  r.post("/settings/ring-sounds", async (c) => {
    const body = await c.req.parseBody().catch(() => ({}) as Record<string, unknown>);
    const file = body.file instanceof File ? new Uint8Array(await body.file.arrayBuffer()) : undefined;
    const res = sounds.add(body.name, file);
    return "sound" in res ? c.json(res.sound, 201) : c.json({ errors: res.errors }, 400);
  });

  r.delete("/settings/ring-sounds/:id", (c) => c.body(null, sounds.remove(Number(c.req.param("id"))) ? 204 : 404));

  r.get("/settings/ring-sounds/:id/file", (c) => {
    const s = sounds.file(Number(c.req.param("id")));
    return s ? c.body(readFileSync(s.path), 200, { "content-type": MIME[s.format] }) : c.body(null, 404);
  });

  r.put("/settings/ring-tones", async (c) => {
    const errors = sounds.setTones(await c.req.json().catch(() => null));
    return errors ? c.json({ errors }, 400) : c.body(null, 204);
  });

  return r;
}
