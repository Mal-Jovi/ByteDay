import { defineConfig } from "@playwright/test";
export default defineConfig({
  timeout: 90000,
  testDir: "./e2e",
  testMatch: "*.pw.ts",
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:1420",
    channel: process.env.BYTEDAY_BROWSER || "chrome",
    reducedMotion: "reduce",
  },
  webServer: {
    command: "npm run dev -- --host 127.0.0.1",
    url: "http://127.0.0.1:1420",
    reuseExistingServer: false,
  },
});
