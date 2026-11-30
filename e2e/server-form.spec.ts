import { expect, type Page, test } from "@playwright/test";
import { createServer, login } from "./helpers.ts";

const mcpUrl = `http://127.0.0.1:${process.env.E2E_MCP_PORT ?? 3212}/mcp`;
const rand = () => Math.random().toString(36).slice(2, 8);

type Listed = { id: number; name: string; hasToken: boolean }[];
const listServers = async (page: Page) => ((await (await page.request.get("/api/settings")).json()) as { servers: Listed }).servers;

let names: string[];
test.beforeEach(async ({ page }) => {
  names = [];
  await login(page);
});
// Aufräumen anhand der in diesem Test benutzten Namen (ohne Groß-/Kleinschreibung)
test.afterEach(async ({ page }) => {
  for (const s of await listServers(page))
    if (names.includes(s.name.toLowerCase())) await page.request.delete(`/api/settings/servers/${s.id}`);
});

const track = (name: string) => (names.push(name.toLowerCase()), name);
const openNew = async (page: Page) => {
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
};
const openServer = async (page: Page, name: string) => {
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await page.getByTestId(/^server-/).filter({ hasText: name }).getByText(/127\.0\.0\.1:\d+\/mcp/).click();
};
const fill = async (page: Page, v: { name: string; url?: string; description?: string; token?: string }) => {
  await page.getByLabel("Name", { exact: true }).fill(v.name);
  await page.getByLabel("URL", { exact: true }).fill(v.url ?? mcpUrl);
  if (v.description) await page.getByLabel("Beschreibung", { exact: true }).fill(v.description);
  if (v.token) await page.getByLabel("Bearer-Token (optional)").fill(v.token);
};
const card = (page: Page, mode: RegExp) => page.getByRole("radio", { name: mode }).locator("xpath=ancestor::label");

test("Anlegen mit Token und Bestätigung „Immer“", async ({ page, isMobile }) => {
  const name = track(`E2E ${rand()}`);
  await openNew(page);
  await fill(page, { name, description: "Testliste", token: "e2e-token" });
  await page.getByRole("radio", { name: /Über Assist-Server/ }).click();
  await page.getByRole("combobox", { name: "Bestätigung vor dem Ausführen" }).click();
  await page.getByRole("option", { name: "Immer" }).click();
  await page.locator("form").getByRole("button", { name: "Speichern", exact: true }).click();

  const listed = page.getByTestId(/^server-/).filter({ hasText: name });
  await expect(listed.getByText("Über Assist-Server")).toBeVisible();
  await expect(listed.getByText("Bestätigung: immer")).toBeVisible();
  if (isMobile) {
    await expect(page).toHaveURL(/#settings$/);
    await listed.getByText(/127\.0\.0\.1:\d+\/mcp/).click();
  }
  await expect(page.getByText("Gesetzt", { exact: true })).toBeVisible();
});

test("Feldfehler vom Server stehen unter den Feldern, es entsteht kein Server", async ({ page, isMobile }) => {
  test.skip(!isMobile, "nur iphone");
  const first = track(`E2E ${rand()}`);
  await createServer(page, first);
  await openNew(page);
  await fill(page, { name: first.toLowerCase() });
  await page.locator("form").getByRole("button", { name: "Speichern", exact: true }).click();

  const nameField = page.getByLabel("Name", { exact: true });
  await expect(nameField).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Es gibt schon einen Server mit diesem Namen.")).toBeVisible();
  await expect(page.getByLabel("Beschreibung", { exact: true })).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByText("Bitte beschreiben, wofür der Server da ist.")).toBeVisible();
  expect((await listServers(page)).filter((s) => s.name.toLowerCase() === first.toLowerCase())).toHaveLength(1);
});

test("Fehler zum Modus steht in der Modus-Karte", async ({ page, isMobile }) => {
  test.skip(isMobile, "nur desktop");
  await openNew(page);
  await fill(page, { name: track(`E2E ${rand()}`), url: "http://192.168.178.40/mcp", description: "Test" });
  await page.getByRole("radio", { name: /Direkt über OpenAI/ }).click();
  await page.locator("form").getByRole("button", { name: "Speichern", exact: true }).click();
  await expect(card(page, /Direkt über OpenAI/)).toContainText("Braucht eine öffentliche https-Adresse");
});

test("Token entfernen", async ({ page, isMobile }) => {
  test.skip(isMobile, "nur desktop");
  const server = await createServer(page, track(`E2E ${rand()}`));
  await openServer(page, server.name);
  await page.getByRole("button", { name: "Entfernen" }).click();
  await page.locator("form").getByRole("button", { name: "Speichern", exact: true }).click();
  await expect.poll(async () => (await listServers(page)).find((s) => s.id === server.id)?.hasToken).toBe(false);
  await page.reload();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue(server.name);
  await expect(page.getByLabel("Bearer-Token (optional)")).toHaveValue("");
  await expect(page.getByText("Gesetzt", { exact: true })).toHaveCount(0);
});

test("Löschen: Abbrechen behält, Löschen entfernt", async ({ page, isMobile }) => {
  const server = await createServer(page, track(`E2E ${rand()}`));
  await openServer(page, server.name);
  const del = page.getByRole("button", { name: isMobile ? "Server löschen" : "Löschen", exact: true });
  await del.click();
  const dialog = page.getByRole("alertdialog", { name: `${server.name} löschen?` });
  await expect(dialog).toContainText("Der Server und sein gespeicherter Token werden entfernt.");
  await dialog.getByRole("button", { name: "Abbrechen" }).click();
  await expect(dialog).toBeHidden();
  expect((await listServers(page)).some((s) => s.id === server.id)).toBe(true);

  await del.click();
  await dialog.getByRole("button", { name: "Löschen", exact: true }).click();
  await expect(page).toHaveURL(/#settings$/);
  await expect(page.getByTestId(`server-${server.id}`)).toHaveCount(0);
  expect((await listServers(page)).some((s) => s.id === server.id)).toBe(false);
});

test("Select öffnet als dunkles Popover, Option per Tap", async ({ page, isMobile }) => {
  test.skip(!isMobile, "nur iphone");
  await openNew(page);
  const select = page.getByRole("combobox", { name: "Bestätigung vor dem Ausführen" });
  await select.tap();
  const list = page.getByRole("listbox");
  await expect(list).toBeVisible();
  const [r, g, b] = (await list.evaluate((el) => getComputedStyle(el).backgroundColor)).match(/\d+/g)!.map(Number) as [number, number, number];
  expect(r + g + b).toBeLessThan(200);
  const option = page.getByRole("option", { name: "Nie" });
  expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await option.tap();
  await expect(select).toContainText("Nie");
});

const saveForm = (page: Page) => page.locator("form").getByRole("button", { name: "Speichern", exact: true }).click();
const isEnabled = async (page: Page, id: number) => (await (await page.request.get("/api/settings")).json()).servers.find((s: { id: number }) => s.id === id).enabled;

test("Aktiv in der Liste umgeschaltet: Speichern und Verwerfen im Formular behalten den Stand", async ({ page, isMobile }) => {
  test.skip(isMobile, "nur desktop");
  const server = await createServer(page, track(`E2E ${rand()}`));
  await openServer(page, server.name);
  await page.getByRole("switch", { name: `${server.name} aktiv` }).click();
  await expect(page.getByRole("switch", { name: "Aktiv", exact: true })).not.toBeChecked();
  await page.getByRole("button", { name: "Verwerfen" }).click();
  await expect(page.getByRole("switch", { name: "Aktiv", exact: true })).not.toBeChecked();
  await saveForm(page);
  await expect(page.locator("form").getByRole("button", { name: "Speichern", exact: true })).toBeEnabled();
  expect(await isEnabled(page, server.id)).toBe(false);
  await expect(page.getByRole("switch", { name: `${server.name} aktiv` })).not.toBeChecked();
});

test("Token ersetzen: nach dem Speichern steht wieder „Gesetzt“", async ({ page, isMobile }) => {
  test.skip(isMobile, "nur desktop");
  const server = await createServer(page, track(`E2E ${rand()}`));
  await openServer(page, server.name);
  await page.getByRole("button", { name: "Ersetzen" }).click();
  await page.getByLabel("Bearer-Token (optional)").fill("neuer-token");
  await saveForm(page);
  await expect(page.getByText("Gesetzt", { exact: true })).toBeVisible();
  await expect(page.getByLabel("Bearer-Token (optional)")).toHaveCount(0);
});

test("Kopfzeile: iPhone zeigt Servername und Aktiv-Switch, Desktop den Switch im Panel", async ({ page, isMobile }) => {
  const server = await createServer(page, track(`E2E ${rand()}`));
  await openServer(page, server.name);
  const header = page.getByRole("banner");
  const sw = page.getByRole("switch", { name: "Aktiv", exact: true });
  await expect(sw).toBeVisible();
  if (isMobile) {
    await expect(header.getByRole("heading", { name: server.name })).toBeVisible();
    await expect(header.getByRole("switch", { name: "Aktiv", exact: true })).toBeVisible();
    await header.getByRole("switch", { name: "Aktiv", exact: true }).click();
    await expect.poll(() => isEnabled(page, server.id)).toBe(false);
  } else {
    await expect(header.getByRole("heading", { name: "Einstellungen" })).toBeVisible();
    await expect(header.getByRole("switch")).toHaveCount(0);
  }
});

const box = async (l: import("@playwright/test").Locator) => (await l.boundingBox())!;

test("Auswahl „Bestätigung“ ist so hoch wie die Eingabefelder (≥ 44 px)", async ({ page, isMobile }) => {
  test.skip(!isMobile, "nur iphone");
  await openNew(page);
  expect((await box(page.getByRole("combobox", { name: "Bestätigung vor dem Ausführen" }))).height).toBeGreaterThanOrEqual(44);
});

test("Desktop-Panel: Überschrift, Löschen oben rechts, Felder im 2er-Raster, Aktionen rechts unten", async ({ page, isMobile }) => {
  test.skip(isMobile, "nur desktop");
  const server = await createServer(page, track(`E2E ${rand()}`));
  await openServer(page, server.name);
  const form = page.locator("form").filter({ hasText: "Bearer-Token" });
  const f = await box(form);
  const heading = form.getByRole("heading", { name: `${server.name} bearbeiten` });
  await expect(heading).toBeVisible();
  const del = await box(form.getByRole("button", { name: "Löschen", exact: true }));
  expect(del.y).toBeLessThan((await box(page.getByLabel("Name", { exact: true }))).y);
  expect(f.x + f.width - (del.x + del.width)).toBeLessThan(4);

  const name = await box(page.getByLabel("Name", { exact: true }));
  const url = await box(page.getByLabel("URL", { exact: true }));
  const desc = await box(page.getByLabel("Beschreibung", { exact: true }));
  const confirm = await box(page.getByRole("combobox", { name: "Bestätigung vor dem Ausführen" }));
  expect(Math.abs(name.y - url.y)).toBeLessThan(2);
  expect(url.x).toBeGreaterThan(name.x + name.width - 1);
  expect(Math.abs(confirm.y - (await box(form.getByText("Gesetzt", { exact: true }))).y)).toBeLessThan(40);
  expect(confirm.x).toBeGreaterThan(name.x + name.width - 1);
  expect(desc.width).toBeGreaterThan(f.width - 2);
  expect(f.width).toBeGreaterThan(560);

  const save = await box(form.getByRole("button", { name: "Speichern", exact: true }));
  const discard = await box(form.getByRole("button", { name: "Verwerfen" }));
  expect(f.x + f.width - (save.x + save.width)).toBeLessThan(4);
  expect(discard.x + discard.width).toBeLessThan(save.x);
});

test("Desktop-Panel: neuer Server heißt „Neuer Server“", async ({ page, isMobile }) => {
  test.skip(isMobile, "nur desktop");
  await openNew(page);
  await expect(page.locator("form").getByRole("heading", { name: "Neuer Server" })).toBeVisible();
});

test("Modus-Fehler verschwindet beim Wechsel des Modus", async ({ page, isMobile }) => {
  test.skip(isMobile, "nur desktop");
  await openNew(page);
  await fill(page, { name: track(`E2E ${rand()}`), url: "http://192.168.178.40/mcp", description: "Test" });
  await page.getByRole("radio", { name: /^Direkt über OpenAI/ }).click();
  await saveForm(page);
  await expect(page.getByText("Braucht eine öffentliche https-Adresse")).toBeVisible();
  await page.getByRole("radio", { name: /^Über Assist-Server/ }).click();
  await page.getByRole("radio", { name: /^Direkt über OpenAI/ }).click();
  await expect(page.getByText("Braucht eine öffentliche https-Adresse")).toHaveCount(0);
});
