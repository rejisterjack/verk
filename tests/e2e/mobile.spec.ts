import { expect, test } from "@playwright/test";

import { loginAsDemo } from "./helpers/auth";

const MOBILE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 800 };

test.describe("mobile shell", () => {
  test.use({ viewport: MOBILE });

  test.beforeEach(async ({ page }) => {
    await loginAsDemo(page);
  });

  test("top bar replaces the sidebar below lg", async ({ page }) => {
    await page.goto("/t/acme-engineering/issues");

    const banner = page.getByRole("banner");

    await expect(
      banner.getByRole("button", { name: "Open navigation" }),
    ).toBeVisible();
    await expect(
      banner.getByRole("button", { name: "New issue" }),
    ).toBeVisible();
    // Closed drawer is hidden (visibility, not just off-screen).
    await expect(page.locator("#verk-sidebar")).toBeHidden();
  });

  test("hamburger opens the drawer and navigation closes it", async ({
    page,
  }) => {
    await page.goto("/t/acme-engineering/issues");

    await page.getByRole("button", { name: "Open navigation" }).click();
    await expect(page.locator("#verk-sidebar")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Close navigation" }),
    ).toBeFocused();

    // Tap a nav link — the route changes and the drawer dismisses itself.
    await page.locator("#verk-sidebar").getByRole("link", { name: "Projects" }).click();
    await page.waitForURL(/\/projects$/);
    await expect(page.locator("#verk-sidebar")).toBeHidden();
    await expect(
      page.getByRole("heading", { name: "Projects", level: 1 }),
    ).toBeVisible();
  });

  test("issues list uses the full viewport width", async ({ page }) => {
    await page.goto("/t/acme-engineering/issues");

    const main = page.locator("main");
    const box = await main.boundingBox();

    expect(box).not.toBeNull();
    expect(box!.width).toBeGreaterThanOrEqual(MOBILE.width - 1);
    // No horizontal page overflow — the shell clips, so width must fit.
    const scrollWidth = await page.evaluate(
      () => document.documentElement.scrollWidth,
    );

    expect(scrollWidth).toBeLessThanOrEqual(MOBILE.width);
  });

  test("board scrolls columns horizontally", async ({ page }) => {
    await page.goto("/t/acme-engineering/issues?layout=board");

    const scroller = page
      .locator("main .overflow-x-auto")
      .filter({ hasText: "Backlog" })
      .first();

    await expect(scroller).toBeVisible();
    const [scrollWidth, clientWidth] = await scroller.evaluate((el) => [
      el.scrollWidth,
      el.clientWidth,
    ]);

    expect(scrollWidth).toBeGreaterThan(clientWidth);
  });

  test("create issue modal keeps its primary action in the viewport", async ({
    page,
  }) => {
    await page.goto("/t/acme-engineering/issues");

    await page
      .getByRole("banner")
      .getByRole("button", { name: "New issue" })
      .click();
    const create = page.getByRole("button", { name: "Create", exact: true });

    await expect(create).toBeAttached();
    await expect(create).toBeInViewport();
  });

  test("settings shows the mobile section picker", async ({ page }) => {
    await page.goto("/t/acme-engineering/settings");

    await expect(
      page.getByRole("button", { name: /settings section/i }),
    ).toBeVisible();
  });
});

test.describe("desktop shell regression", () => {
  test.use({ viewport: DESKTOP });

  test("sidebar is a static column and the top bar is hidden at lg+", async ({
    page,
  }) => {
    await loginAsDemo(page);
    await page.goto("/t/acme-engineering/issues");

    const sidebar = page.locator("#verk-sidebar");

    await expect(sidebar).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Open navigation" }),
    ).toBeHidden();

    // Static column: sits at the left edge, not fixed overlaying content.
    const position = await sidebar.evaluate(
      (el) => getComputedStyle(el).position,
    );

    expect(position).toBe("static");
  });
});
