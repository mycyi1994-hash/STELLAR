// End-to-end tests of the web app against the live testnet deployment (deployments/testnet.json).
// By default they build this checkout and serve it; E2E_URL points them at a deployed copy instead.
import { defineConfig, devices } from "@playwright/test";

const url = process.env.E2E_URL ?? "http://localhost:4173/";

export default defineConfig({
  testDir: "e2e",
  timeout: 6 * 60_000,
  workers: 1,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], launchOptions: { executablePath: process.env.ORBIT_CHROMIUM }, baseURL: url, trace: "off", screenshot: "only-on-failure" },
  webServer: process.env.E2E_URL
    ? undefined
    : { command: "npm run build && npx vite preview --port 4173 --strictPort", url, reuseExistingServer: !process.env.CI, timeout: 180_000 },
});
