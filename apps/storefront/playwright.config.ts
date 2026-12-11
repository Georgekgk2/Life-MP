import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium-mobile",
      use: { ...devices["Pixel 5"] },
    },
    {
      name: "chromium-desktop",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: [
    {
      command:
        "pnpm run build && mkdir -p .next/standalone/apps/storefront/public .next/standalone/apps/storefront/.next/static && cp -R public/. .next/standalone/apps/storefront/public/ && cp -R .next/static/. .next/standalone/apps/storefront/.next/static/ && node .next/standalone/apps/storefront/server.js",
      url: "http://127.0.0.1:3100",
      reuseExistingServer: false,
      env: {
        NODE_ENV: "production",
        LIFE_RUNTIME_ENV: "public-demo",
        PORT: "3100",
        HOSTNAME: "127.0.0.1",
        CATALOG_SOURCE: "fixtures",
        ALLOW_PUBLIC_DEMO_CATALOG: "true",
        ALLOW_SYNTHETIC_CATALOG: "false",
        LIFE_E2E: "true",
        TEAM_PORTAL_ENABLED: "true",
      },
    },
    {
      command: "node e2e/showcase-mock-commerce.mjs",
      url: "http://127.0.0.1:3102/public/showcase/listings",
      reuseExistingServer: false,
    },
    {
      // Reuses the build above: Playwright starts the servers in order.
      command: "node .next/standalone/apps/storefront/server.js",
      url: "http://127.0.0.1:3101",
      reuseExistingServer: false,
      env: {
        NODE_ENV: "production",
        LIFE_RUNTIME_ENV: "public-demo",
        PORT: "3101",
        HOSTNAME: "127.0.0.1",
        CATALOG_SOURCE: "fixtures",
        ALLOW_PUBLIC_DEMO_CATALOG: "true",
        ALLOW_SYNTHETIC_CATALOG: "false",
        MEDUSA_BACKEND_URL: "http://127.0.0.1:3102",
        SHOWCASE_ENABLED: "true",
      },
    },
  ],
});
