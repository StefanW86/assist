import { defineConfig, devices } from "@playwright/test";

import { ports } from "./e2e/ports.ts";

const mcpPort = Number(process.env.E2E_MCP_PORT ?? 3212);
const livePort = Number(process.env.E2E_LIVE_PORT ?? 3214);

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  outputDir: "test-results",
  fullyParallel: true,
  reporter: "line",
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, baseURL: `http://localhost:${ports.desktop.web}` } },
    { name: "iphone", use: { ...devices["iPhone 15"], baseURL: `http://localhost:${ports.iphone.web}` } },
  ],
  webServer: [
    ...Object.values(ports).map((p) => ({
      command: `node e2e/start-app.ts ${p.web} ${p.device} ${livePort}`,
      url: `http://localhost:${p.web}/api/me`,
      ignoreHTTPSErrors: true,
      // 401 ohne Session zählt als "läuft"
      reuseExistingServer: false,
    })),
    { command: "node e2e/fixtures/mcp-server.ts", port: mcpPort, reuseExistingServer: false },
    { command: "node e2e/fixtures/live-server.ts", url: `http://127.0.0.1:${livePort}`, reuseExistingServer: false },
  ],
});
