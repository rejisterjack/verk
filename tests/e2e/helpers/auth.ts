import { expect, type Page } from "@playwright/test";

/**
 * The suite's own account and team. Nothing is seeded: the first time the suite
 * meets a database, global-setup.ts registers this account and creates the team
 * and the rows below through the real sign-up, onboarding and issue forms.
 * Every spec then signs in here.
 */
export const E2E_EMAIL = process.env.E2E_EMAIL ?? "e2e@verk.dev";
export const E2E_PASSWORD = process.env.E2E_PASSWORD ?? "e2e-local-password";
export const E2E_TEAM_NAME = "Acme Engineering";
/** The slug the specs address directly (`/t/acme-engineering/...`). */
export const E2E_TEAM_SLUG = "acme-engineering";
/** workflows.spec.ts relates this issue to #1 by number. */
export const FIXTURE_ISSUE_COUNT = 5;
export const FIXTURE_ISSUE_TITLE = "Fixture issue 1";
/** phases.spec.ts opens the first project it finds. */
export const FIXTURE_PROJECT_NAME = "Fixture project";

// Dev-mode server actions and first-compile page loads exceed the 5s default.
const settle = { timeout: 30_000 } as const;

export async function signIn(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(E2E_EMAIL);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.waitForURL(/\/(onboarding|t\/)/);
}

/**
 * Registers the account. Safe to repeat: an address that already has one gets
 * the same message as a new one, so the form reveals nothing.
 */
export async function register(page: Page) {
  await page.goto("/register");

  if (!page.url().includes("/register")) {
    throw new Error(
      "Registration is closed on this host, so the suite cannot create its account",
    );
  }

  await page.getByLabel("Name").fill("E2E");
  await page.getByLabel("Email").fill(E2E_EMAIL);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText(/account is ready|Check your email/)).toBeVisible(
    settle,
  );
}

/**
 * The rows the specs open by number or expect to find. Called once the team
 * exists; on a database that already has them it only looks.
 */
export async function ensureFixtures(page: Page) {
  for (let number = 1; number <= FIXTURE_ISSUE_COUNT; number += 1) {
    if (await hasIssue(page, number)) continue;

    await createIssue(page, `Fixture issue ${number}`);
  }

  await page.goto(`/t/${E2E_TEAM_SLUG}/projects`);

  if ((await page.locator('a[href*="/projects/"]').count()) === 0) {
    await page.getByLabel("Project name").fill(FIXTURE_PROJECT_NAME);
    await page.getByRole("button", { name: "Create project" }).click();
    // Creating opens the project's own page; the list links to it afterwards.
    await expect(page).toHaveURL(/\/projects\/[^/?#]+$/, settle);
    await page.goto(`/t/${E2E_TEAM_SLUG}/projects`);
    await expect(page.locator('a[href*="/projects/"]').first()).toBeVisible(
      settle,
    );
  }
}

/**
 * Whether issue `number` exists. The segment has a loading.tsx, so a missing
 * issue can still answer 200: the page body decides.
 */
async function hasIssue(page: Page, number: number) {
  const response = await page.goto(`/t/${E2E_TEAM_SLUG}/issues/${number}`);

  if (response && response.status() === 404) return false;

  // The issue's title is the page's h1; the not-found page has its own.
  const shown = page
    .getByRole("heading", {
      level: 1,
      name: `Fixture issue ${number}`,
      exact: true,
    })
    .waitFor({ state: "visible", timeout: settle.timeout })
    .then(
      () => true,
      () => null,
    );
  const missing = page
    .getByRole("heading", { name: /isn.t here/i })
    .waitFor({ state: "visible", timeout: settle.timeout })
    .then(
      () => false,
      () => null,
    );
  const verdict = await Promise.race([shown, missing]);

  if (verdict === null) {
    throw new Error(`Could not tell whether issue #${number} exists`);
  }

  return verdict;
}

function dialog(page: Page) {
  return page.getByRole("dialog", { name: "New issue" });
}

/** Opens the New issue dialog from the sidebar's button: the one trigger every board has. */
export async function openCreateDialog(page: Page) {
  await page
    .getByRole("complementary", { name: "Sidebar" })
    .getByRole("button", { name: "New issue" })
    .click();
  await expect(dialog(page)).toBeVisible(settle);
}

/** The first estimate the team's scale offers, after "No estimate". */
export async function firstEstimate(page: Page) {
  const value = await dialog(page)
    .locator('select[name="estimate"] option')
    .nth(1)
    .evaluate((option) => (option as HTMLOptionElement).value);

  if (!value) throw new Error("The team's estimate scale offers no estimate");

  return value;
}

async function createIssue(page: Page, title: string) {
  await page.goto(`/t/${E2E_TEAM_SLUG}/issues`);
  await openCreateDialog(page);
  await dialog(page).getByPlaceholder("Issue title").fill(title);
  await dialog(page)
    .getByRole("button", { name: "Create", exact: true })
    .click();
  await expect(page).toHaveURL(new RegExp(`/issues/\\d+(?:[?#].*)?$`), settle);
  await expect(
    page.getByRole("heading", { level: 1, name: title, exact: true }),
  ).toBeVisible(settle);
}
