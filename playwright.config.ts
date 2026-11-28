import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

// Next loads .env.local over .env; mirror that order here so specs can use
// the same Supabase URL/secret the app server does. Node's loader does not
// overwrite variables that already exist, hence local first.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
if (existsSync(".env")) process.loadEnvFile(".env");

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://localhost:3000",
    trace: "on-first-retry",
  },
  // CI builds in its own "Check 8/9" step, so only start the server here.
  // Locally, build + start in one go unless PLAYWRIGHT_BASE_URL points at a
  // server you already run (e.g. `pnpm dev`).
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: process.env.CI ? "pnpm start" : "pnpm build && pnpm start",
        url: "http://localhost:3000/api/health",
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
      },
});
