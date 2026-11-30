import { expect, test } from "@playwright/test";
import { login } from "./helpers.ts";

test("Hinweis-Pille zeigt nicht erreichbare Server bis zurück auf Bereit", async ({ page }) => {
  // Der Docker-Browser hat kein Mikrofon und übernimmt keine Fake-Media-Schalter: synthetischer Ton statt Mikrofon
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const ctx = new AudioContext();
      const dest = ctx.createMediaStreamDestination();
      ctx.createOscillator().connect(dest);
      return dest.stream;
    };
  });
  await login(page);
  await page.route("/api/session", (route) => route.fulfill({ json: { sdp: "ungültig", id: "live_x", unreachable: ["E2E Pantry", "Kalender"] } }));
  await page.getByRole("button", { name: "Gespräch starten" }).click();
  const pill = page.getByText("E2E Pantry, Kalender nicht erreichbar");
  await expect(pill).toBeVisible();
  await expect(page.getByRole("alert")).toHaveText("Verbindung fehlgeschlagen");
  await expect(page.getByText("Bereit")).toBeVisible();
  await expect(pill).toBeVisible();
});
