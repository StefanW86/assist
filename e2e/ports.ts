const port = Number(process.env.E2E_PORT ?? 3210);
const devicePort = Number(process.env.E2E_DEVICE_PORT ?? 3220);

/** Web- und Geräte-Port je Playwright-Projekt (eine App-Instanz je Gerät). */
export const ports = {
  desktop: { web: port, device: devicePort },
  iphone: { web: port + 1, device: devicePort + 1 },
};
