import { expect, type Page, test } from "@playwright/test";
import { fakeSession, installFakeRtc } from "./fixtures/fake-rtc.ts";
import { login } from "./helpers.ts";

async function start(page: Page, idleS: number) {
  await installFakeRtc(page);
  await login(page);
  await page.route("/api/session", (route) => route.fulfill(fakeSession(idleS)));
  await page.getByRole("button", { name: "Gespräch starten" }).click();
  await expect(page.getByText("Hört zu")).toBeVisible();
}

const conversations = async (page: Page, endReason: string) => {
  const { conversations } = await (await page.request.get("/api/test")).json();
  return conversations.filter((c: any) => c.source === "browser" && c.endReason === endReason);
};

test.describe("Kostenschutz im Browser", () => {
  test("Leerlauf beendet das Gespräch und wird gemeldet", async ({ page }) => {
    await start(page, 5);
    await expect(page.getByText("Gespräch wegen Inaktivität beendet")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText("Bereit")).toBeVisible();
    expect(await page.evaluate(() => (window as any).__live.sent.some((e: any) => e.type === "session.close"))).toBe(true);
    await expect.poll(async () => (await conversations(page, "idle")).map((c: any) => c.billedSeconds)).toContain(7);
  });

  test("Assistenten-Transkript hält die Sitzung offen", async ({ page }) => {
    test.setTimeout(30_000);
    await start(page, 5);
    for (let i = 0; i < 4; i++) {
      await page.evaluate(() => (window as any).__live.emit({ type: "session.output_transcript.delta", delta: "Hallo " }));
      await page.waitForTimeout(2000);
    }
    await expect(page.getByText("Hört zu")).toBeVisible();
    await page.getByRole("button", { name: "Gespräch beenden" }).click();
    await expect(page.getByText("Bereit")).toBeVisible();
  });

  test("Hörbare Tonausgabe hält die Sitzung offen, danach gilt der Leerlauf", async ({ page }) => {
    test.setTimeout(40_000);
    await start(page, 5);
    await page.evaluate(() => (window as any).__live.speak(true));
    await page.waitForTimeout(8000);
    await expect(page.getByText("Hört zu")).toBeVisible();
    await page.evaluate(() => (window as any).__live.speak(false));
    await expect(page.getByText("Gespräch wegen Inaktivität beendet")).toBeVisible({ timeout: 12_000 });
  });

  test("Verbergen der Seite schließt die Sitzung", async ({ page }) => {
    await start(page, 60);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(page.getByText("Bereit")).toBeVisible();
    await expect.poll(async () => (await conversations(page, "hidden")).length).toBeGreaterThan(0);
  });

  test("Stopp-Wort beendet das Gespräch sofort", async ({ page }) => {
    await start(page, 60);
    const before = (await conversations(page, "user")).length;
    await page.evaluate(() => (window as any).__live.emit({ type: "session.input_transcript.delta", delta: "Okay, danke." }));
    await expect(page.getByText("Bereit")).toBeVisible({ timeout: 3000 });
    expect(await page.evaluate(() => (window as any).__live.sent.some((e: any) => e.type === "session.close"))).toBe(true);
    await expect.poll(async () => (await conversations(page, "user")).length).toBe(before + 1);
  });

  test("Verbergen schließt laufende Transkripte ab: die letzte Runde ist vollständig", async ({ page }) => {
    const marker = Math.random().toString(36).slice(2, 8);
    await start(page, 60);
    await page.evaluate((m) => {
      const live = (window as any).__live;
      live.emit({ type: "session.input_transcript.delta", delta: `Frage ${m}` });
      live.emit({ type: "session.output_transcript.delta", delta: `Antwort ${m}` });
    }, marker);
    await page.evaluate(() => {
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect
      .poll(async () => (await conversations(page, "hidden")).flatMap((c: any) => c.rounds).filter((r: any) => r.user === `Frage ${marker}`).map((r: any) => r.assistant))
      .toEqual([`Antwort ${marker}`]);
  });
});
