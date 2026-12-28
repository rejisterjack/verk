import { expect, test } from "@playwright/test";
import { bootstrapTeam, sessionClient } from "./helpers";

test("reviews require a decision and preserve concurrent issue edits", async ({
  page,
}) => {
  const slug = await bootstrapTeam(page, "review");
  const { teams } = await (await page.request.get("/api/auth/me")).json();
  const team = teams[0].id;
  const sdk = sessionClient(page);
  const issue = await sdk.createIssue(team, { title: "Draft release" });
  const brief = await sdk.requestContext(team, {
    kind: "issue",
    targetId: issue.id,
    tokenBudget: 256,
  });
  expect(brief.tokenEstimate).toBeLessThanOrEqual(256);
  const snapshot = await sdk.getContextSnapshot(team, brief.id);
  expect(snapshot.contentHash).toBe(brief.contentHash);
  expect(snapshot.items[0].sourceId).toBe(issue.id);
  expect(snapshot.items[0].content).toContain("Draft release");
  const propose = (title: string) =>
    sdk.createProtectedProposal(team, {
      kind: "issue.update",
      payload: { issueId: issue.id, changes: { title } },
      reason: "Review the release title",
      baseRevision: issue.revision,
    });
  const proposal = await propose("Ship release");
  const missing = await page.request.patch(
    `/api/teams/${team}/proposals/${proposal.id}`,
    { data: {} },
  );
  expect(missing.status()).toBe(400);
  expect(
    (await sdk.listProposals(team, "PENDING")).proposals[0].issue.title,
  ).toBe("Draft release");
  const stale = await propose("Conflicting edit");
  await page.goto(`/t/${slug}/agents`);
  await page.getByLabel("Token limit").fill("256");
  await page.getByRole("button", { name: "Create team brief" }).click();
  await expect(page.getByText(/Estimated tokens .* of 256/)).toBeVisible();
  // The other proposal's issue heading changes to the newly approved title.
  // Match the proposed value, which must disappear from the pending list.
  const first = page.getByRole("article").filter({
    has: page.getByRole("definition").filter({ hasText: /^Ship release$/ }),
  });
  page.once("dialog", (dialog) => dialog.accept());
  await first.getByRole("button", { name: "Approve and apply" }).click();
  await expect(first).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Approve and apply" }),
  ).toBeDisabled();
  expect((await sdk.getIssue(team, issue.id)).title).toBe("Ship release");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Reject proposal" }).click();
  await expect(page.getByText("No proposals with this status.")).toBeVisible();
  expect((await sdk.listProposals(team, "REJECTED")).proposals[0].id).toBe(
    stale.id,
  );
  await expect(
    sdk.reviewProposal(team, proposal.id, "APPROVED"),
  ).resolves.toMatchObject({ id: proposal.id, status: "APPLIED", replayed: true });
  await expect(
    sdk.reviewProposal(team, proposal.id, "REJECTED"),
  ).rejects.toMatchObject({ status: 409 });
  expect((await sdk.getIssue(team, issue.id)).revision).toBe(
    issue.revision + 1,
  );
});
