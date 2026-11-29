import { defineConfig } from "@playwright/test";

const evidence = process.env.PIRATE_RADIO_QA_EVIDENCE === "1";
// Resolved from this config file. `output/` is gitignored. CI uploads this
// folder, plus traces and screenshots under test-results, when the job fails.
const htmlReportDir = "../../output/qa/playwright-report";

export default defineConfig({
  testDir: ".",
  outputDir: "../../output/qa/test-results",
  timeout: 120_000,
  workers: 1,
  forbidOnly: true,
  globalTeardown: "./redact-traces.ts",
  reporter: process.env.CI
    ? [["list"], ["github"], ["html", { open: "never", outputFolder: htmlReportDir }]]
    : [["list"], ["html", { open: "never", outputFolder: htmlReportDir }]],
  use: {
    browserName: "chromium",
    headless: true,
    ignoreHTTPSErrors: true,
    viewport: { width: 1280, height: 900 },
    screenshot: "only-on-failure",
    trace: evidence ? "on" : "retain-on-failure",
    video: evidence ? { mode: "on", size: { width: 1280, height: 900 } } : "off",
    launchOptions: evidence ? { slowMo: 300 } : {},
  },
});
