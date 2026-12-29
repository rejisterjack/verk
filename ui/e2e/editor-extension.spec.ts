import { test, expect } from "@playwright/test";
import { createRequire } from "node:module";
import { bootstrapTeam } from "./helpers";

const { createExtension, SECRET_KEY } = createRequire(import.meta.url)("../../extensions/vscode/extension.js");

// This fixture runs the extension's own commands and real HTTP transport.
// Only the editor UI and secret store are simulated.
test.use({ trace: "off", screenshot: "off", video: "off" });
test("editor migration opens the created issue and drops a revoked key", async ({ page }) => {
  await bootstrapTeam(page, "editor");
  const { teams } = await (await page.request.get("/api/auth/me")).json();
  const teamId = teams[0].id;
  const keys = "/api/teams/" + teamId + "/api-keys";
  const issued = await page.request.post(keys, { data: { name: "Editor test", role: "MEMBER" } });
  expect(issued.status()).toBe(201);
  const { id, key } = await issued.json();
  const origin = new URL(page.url()).origin;
  const settings = new Map<string, string>([["baseUrl", origin], ["teamId", teamId], ["apiKey", key]]);
  const vault = new Map<string, string>();
  const messages: string[] = [];
  const destinations: string[] = [];
  const commands = new Map<string, () => Promise<void>>();
  const extension = createExtension({
    workspace: { getConfiguration: () => ({
      inspect: (name: string) => ({ globalValue: settings.get(name) }),
      update: async (name: string, value?: string) => {
        if (value === undefined) settings.delete(name);
        else settings.set(name, value);
      },
    }) },
    commands: { registerCommand: (name: string, handler: () => Promise<void>) => commands.set(name, handler) },
    window: {
      showInputBox: async () => "From the editor",
      showErrorMessage: (message: string) => messages.push(message),
    },
    Uri: { parse: (url: string) => url },
    env: { openExternal: async (url: string) => destinations.push(url) },
  });
  const context = {
    subscriptions: [],
    secrets: {
      get: async (name: string) => vault.get(name),
      store: async (name: string, value: string) => vault.set(name, value),
      delete: async (name: string) => vault.delete(name),
    },
  };
  await extension.activate(context);
  expect(settings.has("apiKey")).toBe(false);
  expect(vault.has(SECRET_KEY)).toBe(true);
  const create = commands.get("verk.createIssue")!;
  await create();
  expect(destinations).toHaveLength(1);
  const url = new URL(destinations[0]);
  expect(url.origin).toBe(origin);
  expect(url.pathname).toBe("/t/" + teamId + "/issues");
  expect(url.searchParams.get("issue")).toBeTruthy();
  await page.goto(url.href);
  await expect(page.getByLabel("Issue title", { exact: true })).toHaveValue("From the editor");
  expect((await page.request.delete(keys + "/" + id)).ok()).toBe(true);
  await create();
  expect(destinations).toHaveLength(1);
  expect(vault.has(SECRET_KEY)).toBe(false);
  expect(messages.at(-1)).toContain("Sign in again");
});
