import { defineConfig } from "@playwright/test";

const PORT = 5271;
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: process.env.CI ? 2 : 7,
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${PORT}/`, viewport: { width: 1280, height: 800 }, colorScheme: "dark", contextOptions: { reducedMotion: "reduce" } },
  projects: ["chromium", "firefox", "webkit"].map((name) => ({ name, use: { browserName: name as "chromium",
    // Firefox turns WebGL off on a machine without a graphics card, such as the one that runs these on GitHub.
    launchOptions: name === "firefox" ? { firefoxUserPrefs: { "webgl.force-enabled": true } } : {} } })),
  webServer: { command: `npm run build && uv run --project .. python e2e/sample.py ${PORT}`, url: `http://127.0.0.1:${PORT}/data/index.json`, timeout: 120_000, reuseExistingServer: !process.env.CI },
});
