import { expect, test, type Page } from "@playwright/test";
import { createDevice, deleteDevice, deleteDevicesNamed, login } from "./helpers.ts";

test.beforeEach(async ({ page }) => {
  await login(page);
});

const rand = () => `E2E ${Math.random().toString(36).slice(2, 8)}`;
const TOKEN = /[\w-]{43,}/;

async function withEndpoint(page: Page, deviceEndpoint: string | null = "ws://192.0.2.1:3300/device/ws") {
  await page.route("**/api/settings", async (route) => {
    const res = await route.fetch();
    await route.fulfill({ response: res, json: { ...(await res.json()), deviceEndpoint } });
  });
}

test("Gerät hinzufügen zeigt die Adresse einmalig", async ({ page }) => {
  const name = rand();
  await withEndpoint(page);
  try {
    await page.getByRole("button", { name: "Einstellungen" }).click();
    await page.getByLabel("Name des Geräts").fill(name);
    await page.getByRole("button", { name: "Gerät hinzufügen" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByTestId("device-address")).toHaveText(/^ws:\/\/192\.0\.2\.1:3300\/device\/ws\?token=[\w-]{43,}$/);
    await expect(dialog.getByText("Die Adresse wird nur jetzt angezeigt. Trage sie in secrets.yaml ein.")).toBeVisible();
    await dialog.getByRole("button", { name: "Schließen" }).click();
    await expect(page.getByText(name)).toBeVisible();
    await expect(page.getByText("?token=")).toHaveCount(0);
    await page.reload();
    await expect(page.getByText(name)).toBeVisible();
    await expect(page.getByText("?token=")).toHaveCount(0);
  } finally {
    await deleteDevicesNamed(page, name);
  }
});

test("Ohne Geräte-Port zeigt der Dialog nur das Token und den Hinweis", async ({ page }) => {
  const name = rand();
  await withEndpoint(page, null); // die E2E-Instanzen haben einen Geräte-Port
  try {
    await page.getByRole("button", { name: "Einstellungen" }).click();
    await page.getByLabel("Name des Geräts").fill(name);
    await page.getByRole("button", { name: "Gerät hinzufügen" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog.getByTestId("device-address")).toHaveText(new RegExp(`^${TOKEN.source}$`));
    await expect(dialog.getByText("DEVICE_PORT und DEVICE_BIND sind nicht gesetzt")).toBeVisible();
  } finally {
    await deleteDevicesNamed(page, name);
  }
});

test("Doppelter Name zeigt den Fehler am Feld", async ({ page }) => {
  const { device } = await createDevice(page);
  try {
    await page.getByRole("button", { name: "Einstellungen" }).click();
    await page.getByLabel("Name des Geräts").fill(device.name);
    await page.getByRole("button", { name: "Gerät hinzufügen" }).click();
    await expect(page.getByText("Es gibt schon ein Gerät mit diesem Namen.")).toBeVisible();
  } finally {
    await deleteDevice(page, device.id);
  }
});

test("Token neu fragt nach und zeigt ein anderes Token", async ({ page }) => {
  test.skip(test.info().project.name !== "desktop");
  const { device, token } = await createDevice(page);
  try {
    await page.getByRole("button", { name: "Einstellungen" }).click();
    await page.getByRole("button", { name: `Token neu für ${device.name}` }).click();
    const confirm = page.getByRole("alertdialog");
    await expect(confirm.getByText("Das Gerät wird getrennt")).toBeVisible();
    await confirm.getByRole("button", { name: "Token neu" }).click();
    const address = page.getByRole("alertdialog").getByTestId("device-address");
    await expect(address).toHaveText(TOKEN);
    await expect(address).not.toHaveText(token);
  } finally {
    await deleteDevice(page, device.id);
  }
});

test("Switch speichert, Löschen fragt nach; Bedienelemente ≥ 44 px", async ({ page }) => {
  const { device } = await createDevice(page);
  try {
    await page.getByRole("button", { name: "Einstellungen" }).click();
    const sw = page.getByRole("switch", { name: `${device.name} aktiv` });
    await expect(sw).toBeChecked();
    for (const el of [sw, page.getByRole("button", { name: `Token neu für ${device.name}` }), page.getByRole("button", { name: `${device.name} löschen` })])
      expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await sw.click();
    await expect(sw).not.toBeChecked();
    await page.reload();
    await expect(page.getByRole("switch", { name: `${device.name} aktiv` })).toHaveAttribute("aria-checked", "false");

    await page.getByRole("button", { name: `${device.name} löschen` }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Löschen" }).click();
    await expect(page.getByText(device.name)).toHaveCount(0);
  } finally {
    await deleteDevice(page, device.id);
  }
});

test("Gerät umbenennen: Fehler am Feld, Abbrechen, Speichern; Bedienelemente ≥ 44 px", async ({ page }) => {
  const { device } = await createDevice(page);
  const other = await createDevice(page);
  const newName = rand();
  const apiDevice = async () => ((await (await page.request.get("/api/settings")).json()) as { devices: { id: number; name: string; enabled: boolean }[] }).devices.find((d) => d.id === device.id);
  try {
    await page.getByRole("button", { name: "Einstellungen" }).click();
    const rename = page.getByRole("button", { name: `${device.name} umbenennen` });
    expect((await rename.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await rename.click();
    const field = page.getByLabel(`Neuer Name für ${device.name}`);
    const save = page.getByRole("list").getByRole("button", { name: "Speichern" });
    const cancel = page.getByRole("button", { name: "Abbrechen" });
    for (const el of [field, save, cancel]) expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);

    await field.fill("");
    await save.click();
    await expect(page.getByText(/höchstens 40 Zeichen/)).toBeVisible();
    await field.fill("x".repeat(41));
    await save.click();
    await expect(page.getByText(/höchstens 40 Zeichen/)).toBeVisible();
    await field.fill(other.device.name);
    await save.click();
    await expect(page.getByText("Es gibt schon ein Gerät mit diesem Namen.")).toBeVisible();
    expect((await apiDevice())?.name).toBe(device.name);

    await cancel.click();
    await expect(field).toHaveCount(0);
    await expect(page.getByText(device.name)).toBeVisible();

    await page.getByRole("button", { name: `${device.name} umbenennen` }).click();
    await field.fill(newName);
    await save.click();
    await expect(page.getByText(newName)).toBeVisible();
    await expect(field).toHaveCount(0);
    expect(await apiDevice()).toMatchObject({ name: newName, enabled: true });
  } finally {
    await deleteDevice(page, device.id);
    await deleteDevice(page, other.device.id);
  }
});
