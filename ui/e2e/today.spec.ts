import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

// Claim tokens are intentionally absent from saved Playwright artifacts.
test.use({ trace: "off", screenshot: "off", video: "off" });

test("Today separates teams, excludes blocked work and preserves agent review decisions", async ({ page }) => {
  const slug = await bootstrapTeam(page, "today");
  const { teams: [first] } = await (await page.request.get("/api/auth/me")).json();
  const api = "/api/teams/" + first.id;
  const post = async (path: string, data: object) => {
    const response = await page.request.post(path, { data });
    expect(response.ok(), path).toBeTruthy();
    return response.json();
  };
  const { team: other } = await post("/api/teams", { name: "Launchpad", key: "LCH", slug: "today-other" });
  await post(`/api/teams/${other.id}/issues`, { title: "Update pricing", status: "TODO" });
  const { issue } = await post(api + "/issues", { title: "Retry deliveries", status: "TODO" });
  const { issue: blocked } = await post(api + "/issues", { title: "Ship webhook worker", status: "TODO" });
  await post(`${api}/issues/${issue.id}/relations`, { toIssueId: blocked.id, type: "BLOCKS" });
  const { comment } = await post(`${api}/issues/${issue.id}/comments`, { body: "Only retry timeouts" });
  const pin = await page.request.patch(`${api}/comments/${comment.id}`, {
    data: { isDecision: true, updatedAt: comment.updatedAt },
  });
  expect(pin.ok()).toBeTruthy();

  const claim = async () => {
    const state = await (await page.request.get(`${api}/agent/context-state/${issue.id}`)).json();
    return post(api + "/agent/claims", {
      issue: issue.id, agentName: "Worker A",
      expectedRevision: state.revision, expectedContextHash: state.contextHash,
    });
  };
  const submit = (claimToken: string, summary: string) =>
    post(`${api}/agent/claims/${issue.id}/result`, {
      claimToken, summary, workKind: "code", commit: "a".repeat(40),
      testStatus: "passed", typecheckStatus: "passed", inputTokens: 132, outputTokens: 53, costMicros: 5000,
      tests: "12 passed", resultUrl: "https://example.test/pull/1",
      branch: "feature/timeouts", risks: "Verify the retry cap",
    });
  const run = await claim();
  for (const view of ["board", "issues"]) {
    await page.goto(`/t/${slug}/${view}`);
    await expect(page.getByText("Active · Worker A", { exact: true })).toBeVisible();
    await expect(page.getByText("Blocked", { exact: true })).toBeVisible();
    if (view === "board") await expect(page.getByLabel("Move TOD-1")).toBeDisabled();
  }
  await page.goto(`/t/${slug}/today`);
  const next = page.getByRole("region", { name: "Up next" });
  await expect(next).toContainText("Update pricing");
  await expect(next).not.toContainText("Ship webhook worker");
  await expect(page.getByRole("region", { name: "Blocked" })).toContainText("Ship webhook worker");
  await expect(page.getByRole("region", { name: "Active claims" })).toContainText("Worker A");
  await expect(page.getByRole("region", { name: "Recent decisions" })).toContainText("Only retry timeouts");
  await page.getByLabel("Show work for").selectOption(first.id);
  await expect(next).not.toContainText("Update pricing");

  await submit(run.claimToken, "Worker ready");
  await page.getByRole("button", { name: "Refresh today" }).click();
  const review = page.getByRole("region", { name: "Needs your review" });
  await expect(review).toContainText("Worker ready");
  await expect(page.getByRole("region", { name: "Recommended next step" })).toContainText("Review TOD-1");
  await expect(review.getByRole("button", { name: "Request changes" })).toHaveCount(0);
  await review.getByRole("button", { name: "Review evidence for TOD-1" }).click();
  await expect(review.getByText("Commit unverified", { exact: true })).toBeVisible();
  await expect(review).toContainText("12 passed");
  await expect(page.getByRole("region", { name: "Agent usage" })).toContainText("132 input tokens");
  await expect(review).toContainText("CI unverified");
  await expect(review.getByRole("link", { name: /View result/ })).toHaveAttribute("href", "https://example.test/pull/1");
  await page.setViewportSize({ width: 390, height: 850 });
  expect(await page.locator("main").evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await review.getByRole("button", { name: "Request changes" }).click();
  await expect(review.getByRole("button", { name: "Send feedback" })).toBeDisabled();
  await review.getByRole("textbox").fill("Add tests for retries");
  await review.getByRole("button", { name: "Send feedback" }).click();
  await expect(next).toContainText("Retry deliveries");
  await expect(page.getByRole("region", { name: "Recent progress" })).toContainText("Add tests for retries");

  const retry = await claim();
  await submit(retry.claimToken, "Retry tests added");
  await page.reload();
  await page.getByText("Since your last visit", { exact: false }).first().click();
  await expect(page.getByText(/Submitted for review ·/).first()).toBeVisible();
  await review.getByRole("button", { name: "Review evidence for TOD-1" }).click();
  await review.getByRole("button", { name: "Review exception" }).click();
  await expect(review.getByRole("button", { name: "Override and mark done" })).toBeDisabled();
  await review.getByLabel(/safe to override/).fill("Verified the commit and tests locally.");
  await review.getByRole("button", { name: "Override and mark done" }).click();
  await expect(next).toContainText("Ship webhook worker");
  const stats = page.getByRole("region", { name: "Agent usage" });
  await expect(stats).toContainText("1/2 reviews accepted");
  await expect(stats).toContainText("Median time to approval");
  await expect(stats).toContainText("1 exception");
  await expect(page.getByRole("region", { name: "Blocked" })).toHaveCount(0);
  await page.goto(`/t/${slug}/agents`);
  await expect(page.getByText("Retry tests added", { exact: true })).toBeVisible();
  await expect(page.getByText(/Review exception · Verified the commit/)).toBeVisible();
  await expect(page.getByText("Add tests for retries", { exact: true })).toBeVisible();
});

test("Today welcomes an empty team and opens the created issue", async ({ page }) => {
  await bootstrapTeam(page, "morning");
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Start with one issue" })).toBeVisible();
  await page.getByRole("button", { name: "New issue", exact: true }).click();
  await page.getByLabel("Issue title for morning Engineering").fill("Ship beta");
  await page.getByRole("button", { name: "Create and open" }).click();
  await expect(page.getByLabel("Issue title", { exact: true })).toHaveValue("Ship beta");
});

test("one product can tighten evidence checks without changing another team", async ({ page }) => {
  const slug = await bootstrapTeam(page, "productsetup");
  await page.goto(`/t/${slug}/today`);
  await page.getByRole("button", { name: "Add product" }).click();
  await page.getByLabel("Product name").fill("Test delivery");
  await page.getByLabel("Issue prefix").fill("DLV");
  await page.getByRole("button", { name: "Create product" }).click();
  await expect(page).toHaveURL(/\/t\/test-delivery\/today\?scope=product$/);
  await expect(page.getByRole("navigation", { name: "Product links for Test delivery" })).toBeVisible();
  await page.getByRole("link", { name: "Coding agents" }).click();
  await page.getByText("Review requirements", { exact: true }).click();
  const ci = page.getByRole("checkbox", { name: /Passing CI/ });
  await expect(ci).not.toBeChecked();
  const preset = page.getByLabel("Review preset");
  await expect(preset).toHaveValue("Professional");
  await preset.selectOption("Personal");
  await expect(page.getByText(/without independent commit verification/)).toBeVisible();
  await preset.selectOption("Strict");
  await expect(ci).toBeChecked();
  await expect(page.getByRole("button", { name: "Save requirements" })).toBeDisabled();
  await page.getByLabel("Reason for changing the policy").fill("Delivery builds must pass provider CI");
  await page.getByRole("button", { name: "Save requirements" }).click();
  await expect(page.getByText(/Last update · Delivery builds/)).toBeVisible();
  await page.reload();
  await page.getByText("Review requirements", { exact: true }).click();
  await expect(ci).toBeChecked();
  await expect(preset).toHaveValue("Strict");
  await page.goto(`/t/${slug}/agents`);
  await page.getByText("Review requirements", { exact: true }).click();
  await expect(ci).not.toBeChecked();
});
