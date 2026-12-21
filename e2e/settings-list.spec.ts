import { expect, test } from "@playwright/test";
import { createServer, deleteServer, login, openSection } from "./helpers.ts";

let server: { id: number; name: string };

test.beforeEach(async ({ page }) => {
  await login(page);
  server = await createServer(page);
});
test.afterEach(async ({ page }) => deleteServer(page, server.id));

test("Switch speichert, Karte öffnet den Server, Zurück führt zur Liste", async ({ page }) => {
  await openSection(page, "server");
  await expect(page).toHaveURL(/#settings\/server$/);
  const sw = page.getByRole("switch", { name: `${server.name} aktiv` });
  await expect(sw).toBeChecked();
  await sw.click();
  await expect(sw).not.toBeChecked();
  await page.reload();
  await expect(page.getByRole("switch", { name: `${server.name} aktiv` })).toHaveAttribute("aria-checked", "false");

  await page.getByTestId(`server-${server.id}`).getByText(/127\.0\.0\.1:\d+\/mcp/).click(); // neben die Beschriftung, auf den Hosttext
  await expect(page).toHaveURL(new RegExp(`#settings/server/${server.id}$`));
  await page.goBack();
  await expect(page).toHaveURL(/#settings\/server$/);
  await expect(page.getByRole("switch", { name: `${server.name} aktiv` })).toBeVisible();
});

test("Switch springt bei Speicherfehler zurück", async ({ page }) => {
  await openSection(page, "server");
  await page.route("**/api/settings/servers/*", (r) => (r.request().method() === "PUT" ? r.fulfill({ status: 500 }) : r.continue()));
  const sw = page.getByRole("switch", { name: `${server.name} aktiv` });
  await sw.click();
  await expect(page.getByRole("alert").filter({ hasText: "Speichern fehlgeschlagen" })).toBeVisible();
  await expect(sw).toBeChecked();
});

test("Leerzustand", async ({ page, isMobile }) => {
  test.skip(!isMobile, "nur iphone");
  await page.route("**/api/settings", (r) =>
    r.request().method() === "GET" ? r.fulfill({ json: { prompt: "", servers: [], live: { model: "gpt-live-1.1", backendModel: "gpt-6-luna", backendEffort: "low", followUpS: 6, sessionMaxS: 120, browserIdleS: 20, deviceGainPct: 100, deviceGreeting: false, deviceFarewell: false }, devices: [], radioFavorites: [], ringSounds: [], ringTones: { timer: null, alarm: null }, deviceEndpoint: null } }) : r.continue(),
  );
  await openSection(page, "server");
  await expect(page.getByText("Noch keine eigenen Server")).toBeVisible();
  await page.getByRole("button", { name: "Server hinzufügen" }).click();
  await expect(page).toHaveURL(/#settings\/server\/new$/);
});

test("Ohne Auswahl zeigt das Panel einen Hinweis (Desktop)", async ({ page, isMobile }) => {
  test.skip(isMobile, "nur desktop");
  await openSection(page, "server");
  await expect(page.getByText("Server wählen oder hinzufügen")).toBeVisible();
  await page.getByTestId(`server-${server.id}`).getByText(/127\.0\.0\.1:\d+\/mcp/).click();
  await expect(page.getByTestId(`server-${server.id}`)).toHaveCSS("border-color", "rgb(95, 176, 255)");
});

test("Desktop: nach #settings steht der Bereich Assistent, die Navigation hat sieben Einträge, Klick auf Geräte zeigt nur die Geräte", async ({ page, isMobile }) => {
  test.skip(isMobile, "nur desktop");
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await expect(page).toHaveURL(/#settings$/);
  const nav = page.getByRole("navigation", { name: "Bereiche" });
  await expect(nav.getByRole("link")).toHaveCount(7);
  await expect(nav.getByRole("link", { name: "Assistent" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Systemprompt" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Geräte", level: 2 })).toHaveCount(0);

  await nav.getByRole("link", { name: "Geräte" }).click();
  await expect(page).toHaveURL(/#settings\/geraete$/);
  await expect(page.getByRole("heading", { name: "Geräte", level: 2 })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Systemprompt" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Geräte" })).toHaveAttribute("aria-current", "page");
});

test("iPhone: Bereichsliste, Tap neben den Text öffnet die Seite, Zurück führt zur Liste und zum Gespräch", async ({ page, isMobile }) => {
  test.skip(!isMobile, "nur iphone");
  await page.getByRole("button", { name: "Einstellungen" }).click();
  const rows = page.getByRole("navigation", { name: "Bereiche" }).getByRole("link");
  await expect(rows).toHaveCount(7);
  for (const row of await rows.all()) expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await expect(rows.filter({ hasText: "Keine Favoriten" })).toBeVisible();
  await expect(page.getByText(/^\d+ Server, \d+ aktiv$/)).toBeVisible();

  const row = page.locator('a[href="#settings/geraete"]');
  const box = (await row.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width - 60, box.y + box.height / 2); // rechts neben dem Text
  await expect(page).toHaveURL(/#settings\/geraete$/);
  await expect(page.getByRole("heading", { name: "Geräte", level: 2 })).toBeVisible();
  await expect(rows).toHaveCount(0);

  await page.getByRole("button", { name: "Zurück zu den Einstellungen" }).click();
  await expect(page).toHaveURL(/#settings$/);
  await expect(rows).toHaveCount(7);
  await page.getByRole("button", { name: "Zurück zum Gespräch" }).click();
  await expect(page.getByText("Bereit")).toBeVisible();
});

test("Radio und Klingeltöne zeigen die leeren Zustände", async ({ page }) => {
  await openSection(page, "radio");
  await expect(page.getByText("Noch keine Favoriten")).toBeVisible();
  await openSection(page, "toene");
  await expect(page.getByText("Noch keine eigenen Töne")).toBeVisible();
});

test("Größen auf dem iPhone", async ({ page, isMobile }) => {
  test.skip(!isMobile, "nur iphone");
  const height = async (loc: ReturnType<typeof page.getByRole>) => (await loc.boundingBox())!.height;
  expect(await height(page.getByRole("button", { name: "Einstellungen" }))).toBeGreaterThanOrEqual(44);
  await openSection(page, "server");
  expect(await height(page.getByRole("switch", { name: `${server.name} aktiv` }))).toBeGreaterThanOrEqual(44);
  await openSection(page, "assistent");
  expect(await height(page.locator("section").filter({ hasText: "Systemprompt" }).getByRole("button", { name: "Speichern" }))).toBeGreaterThanOrEqual(44);
  // iPhone 15 ist 393 px breit; entscheidend ist, dass nichts über den Viewport hinausragt
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
