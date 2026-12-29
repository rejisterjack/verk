import AxeBuilder from "@axe-core/playwright";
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
    let local = false;
    let resumed = false;
    const notes: { text: string; file: string; line: number }[] = [];
    const trace = {
      base: "a".repeat(40),
      label: "Document checkout",
      events: [[10, "Approved"]],
      startedAt: 10,
      notes,
      resumes: 0,
    };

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
          if (!args?.teamId) {
            if (command === "device_repository")
              return { id: "site", name: "Site", root: "/demo/site", brief: "Use bun run test", codex: true };
            if (
              command === "device_run" &&
              args.issueId === "local-task" &&
              args.repoId === "site" &&
              args.revision === 1 &&
              args.model === "example-model"
            ) {
              local = true;
              resumed = args.resumeId === "work";
              return "work";
            }
            if (command === "native_runs")
              return local
                ? [
                    {
                      id: "work",
                      issue: "local-task",
                      status: "Local review",
                      branch: "verk/work",
                      path: "/demo/work",
                      files: ["checkout.ts"],
                      detail: resumed ? "Work resumed" : "Ready to inspect",
                      overlaps: [],
                      trace,
                    },
                  ]
                : [];
            if (command === "inspect_run" && args.runId === "work" && args.file === "checkout.ts") {
              if (args.action === "diff") return "-old\n+updated";
              if (args.action === "note" && args.line === 2) {
                notes.push({ file: args.file, line: args.line, text: String(args.note) });
                return true;
              }
            }
          }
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
            typeof args.revision === "number" &&
            typeof args.contextHash === "string" &&
            typeof args.contentHash === "string" &&
            args.tokenBudget === 16000 &&
            args.contextHash.length > 10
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
                    trace: { ...trace, notes: [] },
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
  await page.getByRole("button", { name: "Start from Git" }).click();
  await page.getByText("Preview repository guide").click();
  await expect(page.getByText("Use bun run test", { exact: true })).toBeVisible();
  await page.getByLabel("Codex model").fill("example-model");
  await page.getByRole("button", { name: "Run on this device" }).click();
  await page.getByText(/Inspect changes · 1 file/).click();
  await page.getByLabel("Changed file").selectOption("checkout.ts");
  await page.getByRole("button", { name: "View patch" }).click();
  await page.getByRole("button", { name: /updated/ }).click();
  await page.getByLabel("Local review note").fill("Check this edge case");
  await page.getByRole("button", { name: "Save note" }).click();
  await page.getByText(/1 local note/).click();
  await expect(page.getByText(/patch line 2 · Check this edge case/)).toBeVisible();
  const viewport = page.viewportSize()!;
  for (const width of [viewport.width, 390]) {
    await page.setViewportSize({ ...viewport, width });
    const board = page.getByRole("heading", { name: "On this device" }).locator("../..");
    await expect.poll(() => board.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const result = await new AxeBuilder({ page })
      .include("main")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(result.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) }))).toEqual([]);
  }
  await page.setViewportSize(viewport);
  await page.getByRole("button", { name: "Resume worktree" }).click();
  await expect(page.getByText("Work resumed")).toBeVisible();
  await page.getByRole("button", { name: "Run history", exact: true }).click();
  await expect(page.getByText("Work resumed")).toBeVisible();
  await page.getByRole("button", { name: "Back to tasks" }).click();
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
  await page.getByLabel("Brief budget").selectOption("16000");
  await expect(page.getByLabel("Agent prompt")).toHaveValue(/tokenBudget 16000/);
  await page.getByText("Run with local Codex").click();
  await page.getByRole("button", { name: "Review and start" }).click();
  await expect(page.getByText("Added regression test.")).toBeVisible();
  await expect(page.getByText(/Also changed in another worktree/)).toBeVisible();
  await page.getByRole("button", { name: "Send to review" }).click();
  await expect(page.getByText("In review", { exact: true }).first()).toBeVisible();
});
