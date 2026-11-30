import type { Page } from "@playwright/test";

export async function login(page: Page): Promise<void> {
  await page.goto("/");
  await page.getByLabel("Kennwort").fill("e2e-pass");
  await page.getByRole("button", { name: "Anmelden" }).click();
}
