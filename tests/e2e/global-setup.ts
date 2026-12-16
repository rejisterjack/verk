import { chromium, type FullConfig } from "@playwright/test";

import {
  E2E_TEAM_NAME,
  E2E_TEAM_SLUG,
  ensureFixtures,
  register,
  signIn,
} from "./helpers/auth";

/**
 * Nothing is seeded. The first time the suite meets a database this registers
 * the suite's own account, creates its team through onboarding, and adds the
 * rows some specs open by number (helpers/auth.ts). On a database that already
 * has them it only signs in, so a re-run changes nothing.
 */
async function globalSetup(config: FullConfig) {
  // The options the runner resolved for the first project — the browser channel
  // and base URL — so this browser matches the one the specs get.
  const use = config.projects[0]?.use;
  const browser = await chromium.launch({ channel: use?.channel });

  try {
    const page = await browser.newPage({
      baseURL: use?.baseURL ?? "http://localhost:23817",
    });

    await register(page);

    try {
      await signIn(page);
    } catch (error) {
      const held = await page
        .getByText(/Confirm your email before signing in/)
        .isVisible()
        .catch(() => false);

      if (held) {
        throw new Error(
          "This host holds sign-in for email confirmation. The suite signs in right after registering, so run it against a host without an email provider (CI's).",
        );
      }

      throw error;
    }

    await page.goto("/onboarding");

    // /onboarding redirects to the team when the account already has one, and
    // that redirect can be client-side: wait for whichever comes first.
    const needsTeam = await Promise.race([
      page
        .getByRole("button", { name: "Create team" })
        .waitFor({ state: "visible", timeout: 60_000 })
        .then(
          () => true,
          () => true,
        ),
      page.waitForURL(/\/t\/[^/]+\/issues/, { timeout: 60_000 }).then(
        () => false,
        () => true,
      ),
    ]);

    if (needsTeam) {
      await page.getByLabel("Team name").fill(E2E_TEAM_NAME);
      await page.getByLabel("Slug (optional)").fill(E2E_TEAM_SLUG);
      await page.getByRole("button", { name: "Create team" }).click();
      await page.waitForURL(/\/t\/[^/]+\/issues/);
    }

    const slug = /\/t\/([^/]+)\/issues/.exec(page.url())?.[1];

    if (slug !== E2E_TEAM_SLUG) {
      throw new Error(
        `The suite's team came out as "${slug}", not "${E2E_TEAM_SLUG}": another team on this database owns that slug. Run the suite against a database without it.`,
      );
    }

    await ensureFixtures(page);
  } finally {
    await browser.close();
  }
}

export default globalSetup;
