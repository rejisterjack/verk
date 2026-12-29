import { expect, test } from "@playwright/test";
import { bootstrapTeam } from "./helpers";

test("desktop transfers a task once, publishes a reviewed guide and returns a local run to review", async ({
  page,
}) => {
  const slug = await bootstrapTeam(page, "device");
  const {
    teams: [team],
  } = await (await page.request.get("/api/auth/me")).json();
  await page.addInitScript((teamId: string) => {
    let state = "Idle";
    let issue = "";
    Object.defineProperty(window, "__TAURI_INTERNALS__", {
      value: {
        transformCallback: () => 1,
        unregisterCallback: () => {},
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        invoke: async (command: string, args: Record<string, unknown>) => {
          if (command === "device_board")
            return {
              keyring: true,
              board: {
                revision: 1,
                items: [
                  {
                    id: "local-task",
                    product: "Site",
                    title: "Document checkout",
                    status: "TODO",
                    priority: "HIGH",
                    updatedAt: 10,
                    decisions: "Use one API",
                    checks: "CI",
                    details: "Try checkout",
                  },
                ],
              },
            };
          if (args?.teamId !== teamId) return null;
          if (command === "repository_list")
            return {
              codex: true,
              repos: [
                {
                  id: "checkout",
                  name: "Web",
                  root: "/demo/web",
                  head: "abcd",
                  brief: "<!-- verk:product-memory -->\n# Web\nTest with bun run test",
                },
              ],
            };
          if (
            command === "start_native_run" &&
            args.repoId === "checkout" &&
            typeof args.revision === "number"
          ) {
            state = "Inspect changes";
            issue = String(args.issueId);
            return "run1";
          }
          if (command === "submit_native_run" && args.runId === "run1") {
            state = "In review";
            return true;
          }
          if (command === "native_runs")
            return issue
              ? [
                  {
                    id: "run1",
                    issue,
                    status: state,
                    path: "/demo/worktree",
                    branch: "verk/demo",
                    files: ["test.js"],
                    overlaps: ["test.js"],
                    detail: "Local changes",
                    report: "Added regression test.",
                  },
                ]
              : [];
          return null;
        },
      },
    });
    Object.defineProperty(window, "__TAURI_EVENT_PLUGIN_INTERNALS__", {
      value: { unregisterListener: () => {} },
    });
  }, team.id);
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto("/t/" + slug + "/mcp");
  await page.getByRole("button", { name: "Review guide" }).click();
  await page.getByRole("button", { name: "Save to product memory" }).click();
  await expect(page.getByText("Product memory saved in Docs.")).toBeVisible();
  await page.getByRole("button", { name: "Device tasks" }).click();
  const copy = page.getByRole("button", { name: /Copy to device Engineering/i });
  await copy.click();
  await expect(page.getByRole("status")).toContainText("DEV-1");
  await copy.click();
  await expect(copy).toBeEnabled();
  const { issues } = await (await page.request.get("/api/teams/" + team.id + "/issues")).json();
  expect(issues).toHaveLength(1);
  expect(issues[0].description).toContain("Use one API");
  await page.goto("/t/" + slug + "/issues?issue=" + issues[0].id);
  await page.getByRole("button", { name: "Send to agent", exact: true }).click();
  await page.getByText("Run with local Codex").click();
  await page.getByRole("button", { name: "Review and start" }).click();
  await expect(page.getByText("Added regression test.")).toBeVisible();
  await expect(page.getByText(/Also changed in another worktree/)).toBeVisible();
  await page.getByRole("button", { name: "Send to review" }).click();
  await expect(page.getByText("In review", { exact: true }).first()).toBeVisible();
});
