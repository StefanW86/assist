import { expect, test, type Page } from "@playwright/test";
import { createDevice, deleteDevice, login } from "./helpers.ts";
import { connectDevice, runConversation } from "./fixtures/fake-device.ts";
import { ports } from "./ports.ts";

test.beforeEach(async ({ page }) => {
  await login(page);
});

const devicePort = (name: string) => ports[name as keyof typeof ports].device;
const refresh = (page: Page) => page.getByRole("button", { name: "Aktualisieren" }).click();

async function openTestPage(page: Page) {
  await page.getByRole("button", { name: "Einstellungen" }).click();
  await page.getByRole("link", { name: "Test und Messung" }).click();
  await expect(page).toHaveURL(/#test$/);
}

const conversation = (over: object = {}) => ({
  id: 1,
  source: "browser",
  deviceName: null,
  startedAt: "2026-12-01T10:00:00.000Z",
  endedAt: "2026-12-01T10:00:05.000Z",
  billedSeconds: 5,
  wallSeconds: 5,
  setupMs: 300,
  endReason: "user",
  overLimit: false,
  usd: 0.01,
  rounds: [],
  ...over,
});
const noTiming = { mean: null, p95: null }; // so liefert der Server leere Kennzahlen
const stats = { setupMs: noTiming, firstAudioMs: noTiming, today: { seconds: 0, usd: 0 }, days30: { seconds: 0, usd: 0 } };
const mockTest = (page: Page, json: object, status = 200) => page.route("**/api/test", (r) => r.fulfill({ status, json }));

test("Gespräch eines Geräts erscheint mit Runden und Kennzahlen", async ({ page }, info) => {
  const { device, token } = await createDevice(page);
  try {
    await runConversation({ port: devicePort(info.project.name), token });
    await openTestPage(page);
    const row = page.getByRole("button", { name: new RegExp(`Gerät ${device.name}`) });
    await expect(async () => {
      await refresh(page);
      await expect(row).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect(row).toContainText("Gestoppt");
    const box = (await row.boundingBox())!;
    await row.click({ position: { x: box.width - 12, y: box.height / 2 } }); // neben dem Text
    await expect(page.getByText("Test", { exact: true })).toBeVisible();
    await expect(page.getByText("Antwort", { exact: true })).toBeVisible();
    await expect(page.getByTestId("stat-setup")).toHaveText(/\d+ ms/);
    await expect(page.getByText("Erster Ton –")).toBeVisible(); // die Runde hat keinen Messwert
    await expect(page.getByTestId("stat-first-audio")).toHaveText("–"); // früher fälschlich „0 ms“
  } finally {
    await deleteDevice(page, device.id);
  }
});

test("Verbunden und getrennt", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  const { device, token } = await createDevice(page);
  const fake = await connectDevice({ port: devicePort(info.project.name), token });
  try {
    await openTestPage(page);
    const card = page.getByTestId(`device-${device.id}`);
    await expect(async () => {
      await refresh(page);
      await expect(card).toContainText(/verbunden seit \d\d:\d\d/, { timeout: 1000 });
    }).toPass();
    await fake.close();
    await expect(async () => {
      await refresh(page);
      await expect(card).toContainText("getrennt", { timeout: 1000 });
    }).toPass();
  } finally {
    await fake.close();
    await deleteDevice(page, device.id);
  }
});

test("Warnung, leerer Zustand und Ladefehler", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop");
  await mockTest(page, { conversations: [conversation({ overLimit: true })], stats, devices: [] });
  await openTestPage(page);
  await expect(page.getByText(/1 Sitzung lief über die Obergrenze/)).toBeVisible();

  await page.unroute("**/api/test");
  await mockTest(page, { conversations: [], stats, devices: [] });
  await refresh(page);
  await expect(page.getByText("Noch keine Gespräche")).toBeVisible();
  await expect(page.getByTestId("stat-setup")).toHaveText("–");

  await page.unroute("**/api/test");
  await mockTest(page, {}, 500);
  await refresh(page);
  await expect(page.getByText("Laden fehlgeschlagen")).toBeVisible();
  await expect(page.getByRole("button", { name: "Aktualisieren" })).toBeVisible();
});

test("Seite scrollt nicht seitlich", async ({ page }, info) => {
  test.skip(info.project.name !== "iphone");
  await mockTest(page, {
    conversations: [conversation({ source: "device", deviceName: "Ein sehr langer Gerätename ".repeat(3), rounds: [{ user: "x".repeat(300), assistant: "y ".repeat(100), firstAudioMs: 400, tools: [{ name: "werkzeug_mit_langem_namen", ms: 120 }] }] })],
    stats,
    devices: [],
  });
  await openTestPage(page);
  await page.getByRole("button", { name: /Gerät/ }).first().click();
  const { scrollWidth, clientWidth } = await page.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, clientWidth: document.documentElement.clientWidth }));
  expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
});

test("Ohne Messwerte zeigen die Kennzahlen „–“, nie 0 ms", async ({ page }) => {
  const round = { user: "Hallo", assistant: "Hi", firstAudioMs: null, tools: [] };
  await mockTest(page, { conversations: [conversation({ setupMs: null, rounds: [round] })], stats: { ...stats, setupMs: noTiming, firstAudioMs: noTiming }, devices: [] });
  await openTestPage(page);
  await expect(page.getByTestId("stat-setup")).toHaveText("–");
  await expect(page.getByTestId("stat-first-audio")).toHaveText("–");
});
