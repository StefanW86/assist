import { expect, test } from "@playwright/test";
import { login } from "./helpers.ts";

// Chromium braucht ein Fake-Mikrofon; WebKit kennt die Schalter nicht
const FAKE_MEDIA = ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"];
test.use({
  permissions: ["microphone"],
  launchOptions: [async ({ browserName }, use) => use(browserName === "chromium" ? { args: FAKE_MEDIA } : {}), { scope: "worker" }],
});

test("Hinweis-Pille zeigt nicht erreichbare Server bis zurück auf Bereit", async ({ page }) => {
  await login(page);
  await page.route("/api/session", (route) => route.fulfill({ json: { sdp: "ungültig", id: "live_x", unreachable: ["E2E Pantry", "Kalender"] } }));
  await page.getByRole("button", { name: "Gespräch starten" }).click();
  const pill = page.getByText("E2E Pantry, Kalender nicht erreichbar");
  await expect(pill).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("Verbindung fehlgeschlagen");
  await expect(page.getByText("Bereit")).toBeVisible();
  await expect(pill).toBeVisible();
});
