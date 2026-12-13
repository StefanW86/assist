import { expect, test } from "@playwright/test";
import { login } from "./helpers.ts";

test.describe.configure({ mode: "serial" });

type Live = { model: string; followUpS: number; sessionMaxS: number; browserIdleS: number };

test.beforeEach(async ({ page }) => {
  await login(page);
});

const getLive = async (page: import("@playwright/test").Page) => ((await (await page.request.get("/api/settings")).json()) as { live: Live }).live;
const section = (page: import("@playwright/test").Page) => page.locator("section").filter({ has: page.getByRole("heading", { name: "Sprachsitzung" }) });

test("Speichern ist ohne Änderung deaktiviert und wird durch einen Schalter aktiv", async ({ page }) => {
  await page.getByRole("button", { name: "Einstellungen" }).click();
  const save = section(page).getByRole("button", { name: "Speichern" });
  await expect(page.getByLabel("Nachfrage-Fenster")).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByLabel("Begrüßung am Gerät").click();
  await expect(save).toBeEnabled();
});

test("Nachfrage-Fenster speichern und nach Neuladen wiederfinden", async ({ page }) => {
  const old = await getLive(page);
  try {
    await page.getByRole("button", { name: "Einstellungen" }).click();
    const field = page.getByLabel("Nachfrage-Fenster");
    await field.fill("8");
    await section(page).getByRole("button", { name: "Speichern" }).click();
    await expect.poll(async () => (await getLive(page)).followUpS).toBe(8);
    await page.reload();
    await expect(page.getByLabel("Nachfrage-Fenster")).toHaveValue("8");
  } finally {
    await page.request.put("/api/settings/live", { data: old });
  }
});

test("Verstärkung am Gerät speichern und nach Neuladen wiederfinden", async ({ page }) => {
  const old = await getLive(page);
  try {
    await page.getByRole("button", { name: "Einstellungen" }).click();
    await page.getByLabel("Verstärkung am Gerät").fill("300");
    await section(page).getByRole("button", { name: "Speichern" }).click();
    await expect.poll(async () => ((await getLive(page)) as Live & { deviceGainPct: number }).deviceGainPct).toBe(300);
    await page.reload();
    await expect(page.getByLabel("Verstärkung am Gerät")).toHaveValue("300");
  } finally {
    await page.request.put("/api/settings/live", { data: old });
  }
});

test("Modell wählen und speichern", async ({ page }) => {
  const old = await getLive(page);
  try {
    await page.getByRole("button", { name: "Einstellungen" }).click();
    await page.getByLabel("Modell", { exact: true }).click();
    await page.getByRole("option", { name: "gpt-live-1 (abgekündigt)" }).click();
    await section(page).getByRole("button", { name: "Speichern" }).click();
    await expect.poll(async () => (await getLive(page)).model).toBe("gpt-live-1");
  } finally {
    await page.request.put("/api/settings/live", { data: old });
  }
});

test("Ungültiger Wert zeigt den Serverfehler am Feld und speichert nichts", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop-live");
  const old = await getLive(page);
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await page.getByLabel("Nachfrage-Fenster").fill("1");
  await section(page).getByRole("button", { name: "Speichern" }).click();
  await expect(section(page).getByText("Ganze Zahl von 2 bis 30.")).toBeVisible();
  expect(await getLive(page)).toEqual(old);
});
