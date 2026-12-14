import { expect, test } from "@playwright/test";
import { login } from "./helpers.ts";

test("Ohne Gerät verweist der Radio-Abschnitt auf die Geräteverwaltung", async ({ page }) => {
  test.skip(!!test.info().project.use.isMobile, "Timer-Ansicht nur für desktop entworfen");
  await login(page);
  await page.route("**/api/radio", (r) => r.fulfill({ json: { devices: [], favorites: [] } }));
  await page.goto("/#timer");
  const link = page.locator("section").filter({ hasText: "Radio" }).getByRole("link", { name: /Gerät/ });
  await expect(link).toHaveAttribute("href", "#settings/geraete");
  await link.click();
  await expect(page).toHaveURL(/#settings\/geraete$/);
});
