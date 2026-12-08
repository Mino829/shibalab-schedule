import { defineConfig } from "@playwright/test";
import { origin } from "./tests/support/fixture-config";

const node = `"${process.execPath}"`;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  workers: 1,
  use: { baseURL: origin, timezoneId: "America/Los_Angeles", trace: "retain-on-failure" },
  webServer: [
    { command: `${node} tests/support/local-worker.ts`, url: `${origin}/login`, timeout: 45_000 },
  ],
});
