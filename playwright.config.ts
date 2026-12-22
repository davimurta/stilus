import { defineConfig, devices } from "@playwright/test";
import {
  BETTER_AUTH_SECRET,
  EMAIL_OUTBOX,
  DB_SITE_PORT,
  DEAD_API_PORT,
  E2E_DATABASE_URL,
  OFFLINE_SITE_PORT,
  PANEL_PORT,
  PANEL_URL,
  REVALIDATE_SECRET,
  SITE_DATABASE_URL,
  SITE_ID,
  SITE_KEY,
  SITE_PORT,
  SITE_SECRET,
  SITE_URL,
} from "./e2e/support/env";

// Needs `pnpm build` (panel) and `pnpm db:up` first. Static/ISR behaviour only exists in
// production builds, so the example site is built here, against the running panel.
const siteEnv = {
  STILUS_SITE_ID: SITE_ID,
  STILUS_SITE_KEY: SITE_KEY,
  STILUS_REVALIDATE_SECRET: REVALIDATE_SECRET,
};

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: SITE_URL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      name: "panel",
      command: `tsx e2e/support/prepare-db.ts && pnpm --filter panel exec next start --port ${PANEL_PORT}`,
      url: `${PANEL_URL}/api/v1/sites/${SITE_ID}/texts`,
      env: {
        DATABASE_URL: E2E_DATABASE_URL,
        BETTER_AUTH_SECRET,
        BETTER_AUTH_URL: PANEL_URL,
        EMAIL_OUTBOX_FILE: EMAIL_OUTBOX,
        // Background revalidation retries checked every second instead of every 30 seconds.
        STILUS_RETRY_INTERVAL_MS: "1000",
      },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      name: "site",
      command:
        `tsx e2e/support/wait-for.ts ${PANEL_URL} && ` +
        `tsx e2e/support/clear-fetch-cache.ts .next-e2e && ` +
        `pnpm --filter example-site exec next build && ` +
        `pnpm --filter example-site exec next start --port ${SITE_PORT}`,
      url: SITE_URL,
      env: { ...siteEnv, STILUS_API_URL: PANEL_URL, EXAMPLE_SITE_DIST_DIR: ".next-e2e" },
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      name: "site-offline",
      command:
        `tsx e2e/support/clear-fetch-cache.ts .next-e2e-offline && ` +
        `pnpm --filter example-site exec next build && ` +
        `pnpm --filter example-site exec next start --port ${OFFLINE_SITE_PORT}`,
      url: `http://localhost:${OFFLINE_SITE_PORT}`,
      env: {
        ...siteEnv,
        STILUS_API_URL: `http://127.0.0.1:${DEAD_API_PORT}`,
        EXAMPLE_SITE_DIST_DIR: ".next-e2e-offline",
      },
      reuseExistingServer: false,
      timeout: 180_000,
    },
    {
      // Texts and editors in the site's own Postgres (0.3.0): no panel settings at all.
      name: "site-db",
      command:
        `tsx e2e/support/prepare-site-db.ts && ` +
        `tsx e2e/support/clear-fetch-cache.ts .next-e2e-db && ` +
        `pnpm --filter example-site exec next build && ` +
        `pnpm --filter example-site exec next start --port ${DB_SITE_PORT}`,
      url: `http://localhost:${DB_SITE_PORT}`,
      env: {
        STILUS_DATABASE_URL: SITE_DATABASE_URL,
        STILUS_SECRET: SITE_SECRET,
        EXAMPLE_SITE_DIST_DIR: ".next-e2e-db",
      },
      reuseExistingServer: false,
      timeout: 180_000,
    },
  ],
});
