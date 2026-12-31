import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { bootstrapTeam } from "./helpers";

const me = "**/api/auth/me";
const privateError = "private server diagnostics";
const reconnect = "Reconnecting to your workspace…";

// Advance only Date.now. The app's actual retry timers still run normally.
async function wake(page: Page) {
  await page.clock.setFixedTime(new Date(await page.evaluate(() => Date.now() + 60_000)));
  await page.evaluate(() => {
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("pageshow"));
  });
}

test("a wake outage keeps the draft mounted until automatic recovery", async ({page}) => {
  await bootstrapTeam(page, "wake");
  await page.getByRole("button", {name:"New issue", exact:true}).click();
  const draft = page.getByLabel("New issue title");
  await draft.fill("Keep this unsaved task");
  const url = page.url();
  let reads = 0;
  await page.route(me, async route => {
    reads++;
    if (reads === 1) return route.abort("connectionreset");
    if (reads === 2) return route.fulfill({status:503, json:{error:privateError}});
    return route.continue();
  });
  await wake(page);
  const banner = page.getByText(reconnect, {exact:false});
  await expect(banner).toBeVisible();
  await expect(draft).toBeFocused();
  await expect.poll(() => reads).toBe(2);
  await expect(page.locator("body")).not.toContainText(privateError);
  await expect(draft).toHaveValue("Keep this unsaved task");
  await expect(banner).toHaveCount(0, {timeout:8000});
  expect(reads).toBe(3);
  expect(page.url()).toBe(url);
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue("Keep this unsaved task");
});

test("offline and online events preserve the workspace and retry without duplicate writes", async ({page, context}) => {
  await bootstrapTeam(page, "network");
  await page.getByRole("button", {name:"New issue", exact:true}).click();
  const draft = page.getByLabel("New issue title");
  await draft.fill("Offline draft");
  const writes: string[] = [];
  page.on("request", req => {
    if (req.method() !== "GET" && req.url().endsWith("/issues")) writes.push(req.method());
  });
  await context.setOffline(true);
  await expect(page.getByText(/Offline\. Verk will reconnect/)).toBeVisible();
  await expect(draft).toHaveValue("Offline draft");
  const restored = page.waitForResponse(r => r.url().endsWith("/api/auth/me") && r.ok());
  await context.setOffline(false);
  await restored;
  await expect(page.getByText(/Offline\. Verk will reconnect/)).toHaveCount(0);
  await expect(draft).toHaveValue("Offline draft");
  expect(writes).toEqual([]);
});

test("Today keeps its last read through a failed wake and refreshes after session recovery", async ({page}) => {
  const slug = await bootstrapTeam(page, "resume");
  const {teams} = await (await page.request.get("/api/auth/me")).json();
  const api = "/api/teams/" + teams[0].id;
  const saved = await page.request.post(api + "/issues", {data:{title:"Keep visible",status:"TODO"}});
  expect(saved.ok()).toBeTruthy();
  await page.goto("/t/" + slug + "/today");
  const item = page.getByRole("link", {name:/RES-1\s*Keep visible/});
  await expect(item).toBeVisible();
  let down = true;
  await page.route(me, route => down
    ? route.fulfill({status:503,headers:{"Retry-After":"15"},json:{}})
    : route.continue());
  await page.route("**" + api + "/today", route => down
    ? route.fulfill({status:500,json:{}})
    : route.continue());
  await wake(page);
  // The native event bubbles from document to window, where React Query listens.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));
  const stale = page.getByText(/Showing the last update for/);
  await expect(stale).toBeVisible();
  await expect(item).toBeVisible();
  down = false;
  await page.getByRole("button", {name:"Retry now"}).click();
  await expect(stale).toHaveCount(0);
  await expect(item).toBeVisible();
});

test("a manual retry can recover before the next scheduled check", async ({page}) => {
  await bootstrapTeam(page, "manual");
  await expect(page.getByRole("button", {name:"New issue",exact:true})).toBeVisible();
  let reads = 0;
  await page.route(me, route => ++reads === 1
    ? route.fulfill({status:503, headers:{"Retry-After":"15"}, json:{error:privateError}})
    : route.continue());
  await wake(page);
  const retry = page.getByRole("button", {name:"Retry now"});
  await expect(retry).toBeVisible();
  const banner = page.getByRole("status").filter({hasText:reconnect});
  await expect(banner).toBeVisible();
  await expect(banner).toHaveCSS("font-size", "13px");
  const results = await new AxeBuilder({page}).include('[role="status"]').withRules(["color-contrast"]).analyze();
  expect(results.violations).toEqual([]);
  await retry.click();
  await expect(retry).toHaveCount(0);
  expect(reads).toBe(2);
});

test("a cold open retries without redirecting to onboarding or revealing the error", async ({page}) => {
  const slug = await bootstrapTeam(page, "cold");
  // Finish the onboarding document before intercepting the next launch's first read.
  await page.goto("about:blank");
  let attempts = 0;
  await page.route(me, route => ++attempts === 1
    ? route.fulfill({status:500, json:{error:privateError}})
    : route.continue());
  await page.goto("/t/" + slug + "/issues");
  await expect(page.getByRole("heading", {name:reconnect})).toBeVisible();
  await expect(page.locator("body")).not.toContainText(privateError);
  await expect(page.getByRole("button", {name:"New issue",exact:true})).toBeVisible();
  expect(attempts).toBe(2);
});

for (const [status, code, heading] of [
  [401, "UNAUTHORIZED", "Sign in to Verk"],
  [403, "FORBIDDEN", "Workspace access denied"],
  [503, "WORKSPACE_MOVED", "Workspace moved"],
] as const) {
  test("a refresh closes protected content on " + code, async ({page}) => {
    await bootstrapTeam(page, "access" + status);
    const button = page.getByRole("button", {name:"New issue",exact:true});
    await expect(button).toBeVisible();
    let reads = 0;
    await page.route(me, route => {
      reads++;
      return route.fulfill({status, json:{code,error:privateError}});
    });
    await wake(page);
    await expect(page.getByRole("heading", {name:heading})).toBeVisible();
    await expect(button).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText(privateError);
    expect(reads).toBe(1);
    if (status === 403) {
      await page.route(me, route => route.fulfill({status:502, json:{}}));
      await page.getByRole("button", {name:"Try again"}).click();
      await expect(page.getByRole("heading", {name:reconnect})).toBeVisible();
      await expect(button).toHaveCount(0);
    }
  });
}
