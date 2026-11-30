import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.E2E_PORT ?? 3210);
const mcpPort = Number(process.env.E2E_MCP_PORT ?? 3212);
const devicePorts = { desktop: port, iphone: port + 1 };

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.spec.ts",
  outputDir: "test-results",
  fullyParallel: true,
  reporter: "line",
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, baseURL: `http://localhost:${devicePorts.desktop}` } },
    { name: "iphone", use: { ...devices["iPhone 15"], baseURL: `http://localhost:${devicePorts.iphone}` } },
  ],
  webServer: [
    ...Object.values(devicePorts).map((p) => ({
      command: `node e2e/start-app.ts ${p}`,
      url: `http://localhost:${p}/api/me`,
      ignoreHTTPSErrors: true,
      // 401 ohne Session zählt als "läuft"
      reuseExistingServer: false,
    })),
    { command: "node e2e/fixtures/mcp-server.ts", port: mcpPort, reuseExistingServer: false },
  ],
});
