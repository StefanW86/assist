import { expect, test } from "@playwright/test";
import { login } from "./helpers.ts";

test("Login zeigt den Sprachbildschirm", async ({ page }) => {
  await login(page);
  await expect(page.getByText("Bereit")).toBeVisible();
});
