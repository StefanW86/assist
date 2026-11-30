import { expect, type Page, test } from "@playwright/test";
import { login } from "./helpers.ts";

const mcpUrl = `http://127.0.0.1:${process.env.E2E_MCP_PORT ?? 3212}/mcp`;

test.beforeEach(async ({ page }) => {
  await login(page);
});

async function openForm(page: Page, token: string) {
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await page.getByRole("button", { name: "Hinzufügen", exact: true }).click();
  await page.getByLabel("URL", { exact: true }).fill(mcpUrl);
  await page.getByLabel("Bearer-Token (optional)").fill(token);
}

test("Verbindung testen zeigt die Werkzeuge des Servers", async ({ page }) => {
  await openForm(page, "e2e-token");
  await page.getByRole("button", { name: "Verbindung testen" }).click();
  await expect(page.getByText("Verbunden · 3 Werkzeuge")).toBeVisible();
  await expect(page.getByText("1 lesend, 2 schreibend. Schreibende fragen vorher nach.")).toBeVisible();
  await expect(page.getByText("liest", { exact: true })).toHaveCount(1);
  await expect(page.getByText("schreibt", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Erneut testen" })).toBeVisible();
});

test("falscher Token zeigt eine Fehlerbox", async ({ page }) => {
  await openForm(page, "falsch");
  await page.getByRole("button", { name: "Verbindung testen" }).click();
  const alert = page.getByRole("alert").filter({ hasText: "Verbindung fehlgeschlagen" });
  await expect(alert).toContainText("401 – Token prüfen");
  await expect(page.getByText("Speichern geht auch ohne erfolgreichen Test.")).toBeVisible();
});

test("Werkzeugliste: einspaltig, Name links, Tag rechtsbündig, Trennlinie je Zeile", async ({ page, isMobile }) => {
  test.skip(isMobile, "nur desktop");
  await openForm(page, "e2e-token");
  await page.getByRole("button", { name: "Verbindung testen" }).click();
  const rows = page.locator("ul > li").filter({ hasText: /liest|schreibt/ });
  await expect(rows).toHaveCount(3);
  const list = (await rows.first().locator("xpath=..").boundingBox())!;
  let prevY = -1;
  for (let i = 0; i < 3; i++) {
    const row = (await rows.nth(i).boundingBox())!;
    expect(row.y).toBeGreaterThan(prevY);
    prevY = row.y;
    expect(row.width).toBeGreaterThan(list.width - 2);
    const tag = (await rows.nth(i).locator("span").last().boundingBox())!;
    expect(row.x + row.width - (tag.x + tag.width)).toBeLessThan(2);
    expect(await rows.nth(i).evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("1px");
  }
});
