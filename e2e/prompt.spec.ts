import { expect, test } from "@playwright/test";
import { login } from "./helpers.ts";

test.describe.configure({ mode: "serial" });

test("Prompt-Zusatz speichern und nach Neuladen wiederfinden", async ({ page }) => {
  await login(page);
  const old = (await (await page.request.get("/api/settings")).json()).prompt as string;
  try {
    await page.getByRole("button", { name: "Einstellungen" }).click();
    const area = page.getByLabel("Zusatz für den Assistenten");
    const save = page.locator("section").filter({ hasText: "Systemprompt" }).getByRole("button", { name: "Speichern" });
    await expect(save).toBeDisabled();
    await area.fill("Antworte immer kurz.");
    await expect(page.getByText("· 20 / 4000")).toBeVisible();
    await save.click();
    await expect(save).toBeDisabled();
    await page.reload();
    await expect(page).toHaveURL(/#settings$/);
    await expect(page.getByLabel("Zusatz für den Assistenten")).toHaveValue("Antworte immer kurz.");
  } finally {
    await page.request.put("/api/settings/prompt", { data: { prompt: old } });
  }
});
