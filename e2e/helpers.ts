import type { Page } from "@playwright/test";

export async function login(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Kennwort").fill("e2e-pass");
  await page.getByRole("button", { name: "Anmelden" }).click();
  await page.getByText("Bereit").waitFor();
  // WebKit verwirft das Secure-Cookie über http://localhost (Prod läuft hinter https): ohne Secure nachtragen
  const res = await page.request.post("/api/login", { data: { password: "e2e-pass" } });
  const [pair] = res.headers()["set-cookie"]!.split(";");
  const [name, ...value] = pair!.split("=");
  await page.context().addCookies([{ name: name!, value: value.join("="), domain: "localhost", path: "/", httpOnly: true, sameSite: "Strict" }]);
}

/** Legt einen Server „E2E <Zufall>“ per API an; der Aufrufer löscht ihn mit deleteServer. */
export async function createServer(page: Page, name = `E2E ${Math.random().toString(36).slice(2, 8)}`) {
  const res = await page.request.post("/api/settings/servers", {
    data: {
      name,
      url: `http://127.0.0.1:${process.env.E2E_MCP_PORT ?? 3212}/mcp`,
      description: "Test",
      token: "e2e-token",
      mode: "proxy",
      confirm: "writes",
      enabled: true,
    },
  });
  return (await res.json()) as { id: number; name: string };
}

export async function deleteServer(page: Page, id: number): Promise<void> {
  await page.request.delete(`/api/settings/servers/${id}`);
}

/** Legt ein Gerät „E2E <Zufall>“ per API an; der Aufrufer löscht es mit deleteDevice. */
export async function createDevice(page: Page, name = `E2E ${Math.random().toString(36).slice(2, 8)}`) {
  const res = await page.request.post("/api/settings/devices", { data: { name } });
  return (await res.json()) as { device: { id: number; name: string }; token: string };
}

export async function deleteDevice(page: Page, id: number): Promise<void> {
  await page.request.delete(`/api/settings/devices/${id}`);
}

/** Löscht Geräte nach Name (für Geräte, die ein Test über die Oberfläche angelegt hat). */
export async function deleteDevicesNamed(page: Page, name: string): Promise<void> {
  const { devices } = (await (await page.request.get("/api/settings")).json()) as { devices: { id: number; name: string }[] };
  for (const d of devices.filter((x) => x.name === name)) await deleteDevice(page, d.id);
}
