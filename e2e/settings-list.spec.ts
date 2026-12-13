import { expect, test } from "@playwright/test";
import { createServer, deleteServer, login } from "./helpers.ts";

let server: { id: number; name: string };

test.beforeEach(async ({ page }) => {
  await login(page);
  server = await createServer(page);
});
test.afterEach(async ({ page }) => deleteServer(page, server.id));

test("Switch speichert, Karte öffnet den Server, Zurück führt zur Liste", async ({ page }) => {
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await expect(page).toHaveURL(/#settings$/);
  const sw = page.getByRole("switch", { name: `${server.name} aktiv` });
  await expect(sw).toBeChecked();
  await sw.click();
  await expect(sw).not.toBeChecked();
  await page.reload();
  await expect(page.getByRole("switch", { name: `${server.name} aktiv` })).toHaveAttribute("aria-checked", "false");

  await page.getByTestId(`server-${server.id}`).getByText(/127\.0\.0\.1:\d+\/mcp/).click(); // neben die Beschriftung, auf den Hosttext
  await expect(page).toHaveURL(new RegExp(`#settings/server/${server.id}$`));
  await page.goBack();
  await expect(page).toHaveURL(/#settings$/);
  await expect(page.getByRole("switch", { name: `${server.name} aktiv` })).toBeVisible();
});

test("Switch springt bei Speicherfehler zurück", async ({ page }) => {
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await page.route("**/api/settings/servers/*", (r) => (r.request().method() === "PUT" ? r.fulfill({ status: 500 }) : r.continue()));
  const sw = page.getByRole("switch", { name: `${server.name} aktiv` });
  await sw.click();
  await expect(page.getByRole("alert").filter({ hasText: "Speichern fehlgeschlagen" })).toBeVisible();
  await expect(sw).toBeChecked();
});

test("Leerzustand", async ({ page, isMobile }) => {
  test.skip(!isMobile, "nur iphone");
  await page.route("**/api/settings", (r) =>
    r.request().method() === "GET" ? r.fulfill({ json: { prompt: "", servers: [], live: { model: "gpt-live-1.1", backendModel: "gpt-6-luna", followUpS: 6, sessionMaxS: 120, browserIdleS: 20, deviceGainPct: 100, deviceGreeting: false, deviceFarewell: false }, devices: [], deviceEndpoint: null } }) : r.continue(),
  );
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await expect(page.getByText("Noch keine eigenen Server")).toBeVisible();
  await page.getByRole("button", { name: "Server hinzufügen" }).click();
  await expect(page).toHaveURL(/#settings\/server\/new$/);
});

test("Ohne Auswahl zeigt das Panel einen Hinweis (Desktop)", async ({ page, isMobile }) => {
  test.skip(isMobile, "nur desktop");
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await expect(page.getByText("Server wählen oder hinzufügen")).toBeVisible();
  await page.getByTestId(`server-${server.id}`).getByText(/127\.0\.0\.1:\d+\/mcp/).click();
  await expect(page.getByTestId(`server-${server.id}`)).toHaveCSS("border-color", "rgb(95, 176, 255)");
});

test("Größen auf dem iPhone", async ({ page, isMobile }) => {
  test.skip(!isMobile, "nur iphone");
  const height = async (loc: ReturnType<typeof page.getByRole>) => (await loc.boundingBox())!.height;
  expect(await height(page.getByRole("button", { name: "Einstellungen" }))).toBeGreaterThanOrEqual(44);
  await page.getByRole("button", { name: "Einstellungen" }).click();
  expect(await height(page.getByRole("switch", { name: `${server.name} aktiv` }))).toBeGreaterThanOrEqual(44);
  expect(await height(page.locator("section").filter({ hasText: "Systemprompt" }).getByRole("button", { name: "Speichern" }))).toBeGreaterThanOrEqual(44);
  // iPhone 15 ist 393 px breit; entscheidend ist, dass nichts über den Viewport hinausragt
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
