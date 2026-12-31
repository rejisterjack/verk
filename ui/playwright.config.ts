import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const uiDist = fileURLToPath(new URL("./dist", import.meta.url));
const dataDir = process.env.TEST_WORKER_INDEX !== undefined ? process.env.VERK_E2E_DATA_DIR! : mkdtempSync(join(tmpdir(), "verk-e2e-"));
const baseURL = "http://127.0.0.1:23819";
process.env.VERK_E2E_DATA_DIR = dataDir;

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  globalSetup: "./e2e/global.setup.ts",
  globalTeardown: "./e2e/global.teardown.ts",
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    video: "off",
  },
  projects: process.env.VERK_E2E_WEBKIT === "1"
    ? [{ name: "webkit", use: { ...devices["Desktop Safari"] } }]
    : [{
        name: "chromium",
        use: { ...devices["Desktop Chrome"], channel: process.env.VERK_E2E_BROWSER_CHANNEL },
      }],
  webServer: {
    command: process.env.VERK_E2E_USE_BUILT_CLI === "1"
      ? `"${join(repositoryRoot, "target", "debug", "verk")}" serve --port 23819`
      : "cargo run -p verk-cli -- serve --port 23819",
    cwd: repositoryRoot,
    env: {
      ...process.env,
      AUTH_URL: baseURL,
      VERK_MAIL_TOKEN: "",
      VERK_MAIL_ENDPOINT: "",
      VERK_E2E_MAILBOX_KEY: "isolated-playwright-fixture",
      VERK_DATA_DIR: dataDir,
      VERK_UI_DIST_DIR: uiDist,
    },
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
