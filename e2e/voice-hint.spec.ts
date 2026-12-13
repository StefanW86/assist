import { expect, test } from "@playwright/test";
import { installFakeMic } from "./fixtures/fake-rtc.ts";
import { login } from "./helpers.ts";

test("Hinweis-Pille zeigt nicht erreichbare Server bis zurück auf Bereit", async ({ page }) => {
  await installFakeMic(page);
  await login(page);
  await page.route("/api/session", (route) => route.fulfill({ json: { sdp: "ungültig", id: "live_x", unreachable: ["E2E Pantry", "Kalender"] } }));
  await page.getByRole("button", { name: "Gespräch starten" }).click();
  const pill = page.getByText("E2E Pantry, Kalender nicht erreichbar");
  await expect(pill).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("Verbindung fehlgeschlagen");
  await expect(page.getByText("Bereit")).toBeVisible();
  await expect(pill).toBeVisible();
});
