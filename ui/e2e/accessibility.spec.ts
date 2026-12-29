import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

const themes = ["light", "dark"] as const;
const phaseFiveRoutes = [
  "today",
  "issues",
  "board",
  "inbox",
  "settings?tab=desktop",
  "projects",
  "docs",
  "customers",
  "insights",
  "agents",
  "account",
  "settings?tab=members",
  "settings?tab=workflow",
  "settings?tab=automations",
  "settings?tab=import",
  "settings?tab=security",
  "settings?tab=integrations",
] as const;

async function expectNoBlockingAxeViolations(
  page: Page,
  context: string,
  disabledRules: string[] = [],
) {
  const builder = new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
  if (disabledRules.length > 0) builder.disableRules(disabledRules);
  const { violations } = await builder.analyze();
  const blocking = violations
    .filter(({ impact }) => impact === "critical" || impact === "serious")
    .map(({ id, impact, nodes }) => ({
      id,
      impact,
      nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
    }));

  expect.soft(blocking, context).toEqual([]);
}

async function setTheme(page: Page, theme: (typeof themes)[number]) {
  await page.evaluate((selectedTheme) => {
    localStorage.setItem("verk.theme", selectedTheme);
  }, theme);
}

async function openWorkspaceRoute(page: Page, slug: string, route: string) {
  await page.goto(`/t/${slug}/${route}`);
  await expect(page.locator("main h1")).toBeVisible();
}

for (const theme of themes) {
  for (const route of ["/login", "/register"] as const) {
    test(`${route} has no serious accessibility violations in ${theme} theme`, async ({ page }) => {
      await page.addInitScript((selectedTheme) => {
        localStorage.setItem("verk.theme", selectedTheme);
      }, theme);
      await page.goto(route);
      await expect(page.locator("main")).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expectNoBlockingAxeViolations(page, `${route} in ${theme} theme`);
    });
  }
}

test("authenticated Phase 5 routes support accessible themes and adaptations", async ({ page }) => {
  test.setTimeout(180_000);
  const slug = await bootstrapTeam(page, "accessibility");

  await page.getByRole("button", { name: "New issue", exact: true }).click();
  await page.getByLabel("New issue title").fill("Review accessible interactions");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Review accessible interactions", { exact: true })).toBeVisible();

  for (const theme of themes) {
    await setTheme(page, theme);
    for (const route of phaseFiveRoutes) {
      await openWorkspaceRoute(page, slug, route);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expectNoBlockingAxeViolations(page, `${route} in ${theme} theme`);
    }
  }

  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspaceRoute(page, slug, "issues");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const keyboardStops: string[] = [];
  for (let index = 0; index < 6; index += 1) {
    await page.keyboard.press("Tab");
    const focused = await page.evaluate(() => {
      const element = document.activeElement as HTMLElement | null;
      if (!element || element === document.body) return null;
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return {
        identity: element.getAttribute("aria-label") || element.textContent?.trim() || element.tagName,
        focusVisible: element.matches(":focus-visible"),
        visible: rect.width > 0 && rect.height > 0,
        outlineWidth: Number.parseFloat(style.outlineWidth),
      };
    });
    expect(focused, `keyboard stop ${index + 1}`).not.toBeNull();
    expect(focused?.focusVisible, `keyboard stop ${index + 1} uses :focus-visible`).toBe(true);
    expect(focused?.visible, `keyboard stop ${index + 1} is visible`).toBe(true);
    expect(focused?.outlineWidth, `keyboard stop ${index + 1} has a visible outline`).toBeGreaterThan(0);
    keyboardStops.push(focused!.identity);
  }
  expect(new Set(keyboardStops).size).toBe(keyboardStops.length);

  await page.setViewportSize({ width: 640, height: 800 });
  for (const route of ["issues", "projects", "docs", "settings?tab=workflow"] as const) {
    await openWorkspaceRoute(page, slug, route);
    const horizontalOverflow = await page.locator("main").evaluate(
      (element) => element.scrollWidth - element.clientWidth,
    );
    expect(horizontalOverflow, `${route} reflows at an effective 200% zoom`).toBeLessThanOrEqual(1);
  }

  await page.emulateMedia({ reducedMotion: "reduce" });
  await openWorkspaceRoute(page, slug, "issues");
  await expect.poll(() => page.evaluate(
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
  )).toBe(true);
  await page.getByText("Review accessible interactions", { exact: true }).click();
  await expect(page.getByLabel("Issue title", { exact: true })).toBeVisible();
  const longestMotionMs = await page.evaluate(() => {
    const durationMs = (value: string) => Math.max(...value.split(",").map((duration) => {
      const normalized = duration.trim();
      return Number.parseFloat(normalized) * (normalized.endsWith("ms") ? 1 : 1000);
    }));
    return Math.max(...Array.from(document.querySelectorAll("*")).flatMap((element) => {
      const style = getComputedStyle(element);
      return [durationMs(style.animationDuration), durationMs(style.transitionDuration)];
    }));
  });
  expect(longestMotionMs, "reduced motion removes meaningful animation").toBeLessThanOrEqual(1);

  await page.emulateMedia({ forcedColors: "active", reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1280, height: 800 });
  await openWorkspaceRoute(page, slug, "settings?tab=security");
  await expect.poll(() => page.evaluate(
    () => matchMedia("(forced-colors: active)").matches,
  )).toBe(true);
  await expectNoBlockingAxeViolations(
    page,
    "security settings in forced-colors mode",
    ["color-contrast"],
  );
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Tab");
  const forcedColorFocus = await page.evaluate(() => {
    const element = document.activeElement as HTMLElement;
    const style = getComputedStyle(element);
    return {
      focusVisible: element.matches(":focus-visible"),
      outlineStyle: style.outlineStyle,
      outlineWidth: Number.parseFloat(style.outlineWidth),
    };
  });
  expect(forcedColorFocus.focusVisible).toBe(true);
  expect(forcedColorFocus.outlineStyle).not.toBe("none");
  expect(forcedColorFocus.outlineWidth).toBeGreaterThan(0);
});
