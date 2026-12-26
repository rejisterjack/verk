import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const uiDist = fileURLToPath(new URL("./dist", import.meta.url));
const dataDir = mkdtempSync(join(tmpdir(), "verk-e2e-"));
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
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "cargo run -p verk-cli -- serve --port 23819",
    cwd: repositoryRoot,
    env: {
      ...process.env,
      AUTH_URL: baseURL,
      VERK_DATA_DIR: dataDir,
      VERK_UI_DIST_DIR: uiDist,
    },
    url: `${baseURL}/api/health`,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
