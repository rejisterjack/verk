import type { IssueStatus } from "@/lib/generated/prisma/client";

import {
  CheckIcon,
  ClockIcon,
  FolderIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { PriorityIcon, StatusChip } from "@/components/status-chip";
import { SubmitButton as Button } from "@/components/submit-button";
import { TriageRulesForm } from "@/components/triage-rules-form";
import { TriageSuggest } from "@/components/triage-suggest";
import { SelectField } from "@/components/ui/select-field";
import { triageIssueAction } from "@/lib/actions/issues";
import { suggestTriage } from "@/lib/ai";
import { requireTeamBySlug } from "@/lib/rbac";
import { serverTranslator } from "@/lib/server-locale";
import * as issuesService from "@/lib/services/issues";
import * as labelsService from "@/lib/services/labels";
import * as membersService from "@/lib/services/members";
import * as statusRules from "@/lib/services/status-rules";
import * as triageRules from "@/lib/services/triage-rules";
import { issueKeyFor } from "@/lib/team-key";

const STATUS_OPTIONS: { id: IssueStatus; label: string }[] = [
  { id: "BACKLOG", label: "Backlog" },
  { id: "TODO", label: "Todo" },
  { id: "IN_PROGRESS", label: "In progress" },
  { id: "DONE", label: "Done" },
  { id: "CANCELLED", label: "Canceled" },
];

const STATUS_LABELS: Record<string, string> = {
  BACKLOG: "Backlog",
  TODO: "Todo",
  IN_PROGRESS: "In progress",
  DONE: "Done",
  CANCELLED: "Canceled",
};

const SHORT_DATE = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

export default async function TriagePage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug);
  } catch {
    notFound();
  }

  const { team, membership } = teamCtx;

  if (!team.triageEnabled) redirect(`/t/${teamSlug}/issues`);
  const [{ issues }, rules, statusRuleList, labels, members] =
    await Promise.all([
      issuesService.listIssues(
        team.id,
        { triage: true, take: 100 },
        { userId: membership.userId },
      ),
      triageRules.listTriageRules(team.id),
      statusRules.listStatusRules(team.id),
      labelsService.listLabels(team.id),
      membersService.listMembers(team.id),
    ]);

  async function addRule(formData: FormData) {
    "use server";
    const blank = (name: string) => {
      const value = String(formData.get(name) ?? "").trim();

      return value || null;
    };

    try {
      await triageRules.createTriageRule(team.id, {
        titleContains: String(formData.get("titleContains") ?? ""),
        priority: blank("priority"),
        labelId: blank("labelId"),
        setAssigneeId: blank("setAssigneeId"),
        setStatus: blank("setStatus"),
        addLabelId: blank("addLabelId"),
      });
    } catch {
      // A rule needs a title, priority, or label to match.
    }
    redirect(`/t/${teamSlug}/triage`);
  }

  async function removeRule(formData: FormData) {
    "use server";
    await triageRules.deleteTriageRule(
      team.id,
      String(formData.get("ruleId") ?? ""),
    );
    redirect(`/t/${teamSlug}/triage`);
  }

  async function removeStatusRule(formData: FormData) {
    "use server";
    await statusRules.deleteStatusRule(
      team.id,
      String(formData.get("ruleId") ?? ""),
    );
    redirect(`/t/${teamSlug}/triage`);
  }

  const labelOptions = labels.map((label) => ({
    id: label.id,
    label: label.name,
  }));
  const memberOptions = members.map((member) => ({
    id: member.user.id,
    label: member.user.name ?? member.user.email,
  }));

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <ViewToolbar
        actions={
          <>
            <NextLink
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={`/t/${teamSlug}/intake`}
            >
              Intake →
            </NextLink>
            <NextLink
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={`/t/${teamSlug}/issues`}
            >
              Issues →
            </NextLink>
          </>
        }
        description="Review incoming issues before moving them into your backlog. Automate routing with rules."
        title={(await serverTranslator())("triage.title")}
        titleAdornment={
          <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
            {issues.length} waiting
          </span>
        }
      />

      <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-6">
        <div className="mx-auto grid w-full max-w-7xl items-start gap-6 lg:grid-cols-[minmax(0,1fr)_380px] xl:grid-cols-[minmax(0,1fr)_410px]">
          {/* Queue Column */}
          <section className="min-w-0 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-[13px] font-semibold text-foreground">
                  Incoming queue
                </h2>
                <p className="text-[12px] text-muted">
                  Unassigned backlog items and intake requests awaiting a
                  decision.
                </p>
              </div>
              {issues.length > 0 ? (
                <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
                  {issues.length} {issues.length === 1 ? "issue" : "issues"}
                </span>
              ) : null}
            </div>

            {issues.length === 0 ? (
              <div className="rounded-xl border border-separator bg-overlay shadow-sm">
                <EmptyState
                  action={
                    <NextLink
                      className="rounded-md border border-separator bg-surface px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                      href={`/t/${teamSlug}/issues`}
                    >
                      View all issues
                    </NextLink>
                  }
                  description="New intake submissions and unassigned backlog issues will arrive here for review."
                  title="Triage is clear"
                />
              </div>
            ) : (
              <ul className="divide-y divide-separator overflow-hidden rounded-xl border border-separator bg-overlay shadow-sm">
                {issues.map((issue) => (
                  <li
                    key={issue.id}
                    className="space-y-2.5 p-4 transition-colors hover:bg-default/35"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <PriorityIcon priority={issue.priority} />
                          <NextLink
                            className="font-mono text-[11px] font-medium tabular-nums text-muted transition-colors hover:text-accent"
                            href={`/t/${teamSlug}/issues/${issue.number}`}
                          >
                            {issueKeyFor(team, issue.number)}
                          </NextLink>
                          <NextLink
                            className="min-w-0 flex-1 truncate text-[14px] font-medium text-foreground transition-colors hover:text-accent"
                            href={`/t/${teamSlug}/issues/${issue.number}`}
                          >
                            {issue.title}
                          </NextLink>
                        </div>

                        {issue.description ? (
                          <p className="line-clamp-2 text-[12px] leading-relaxed text-muted">
                            {issue.description}
                          </p>
                        ) : null}

                        <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] text-muted">
                          {issue.creator ? (
                            <span>
                              Reported by{" "}
                              <strong className="font-medium text-foreground/80">
                                {issue.creator.name ?? issue.creator.email}
                              </strong>
                            </span>
                          ) : null}
                          <span>· {SHORT_DATE.format(issue.createdAt)}</span>
                          {issue.project ? (
                            <span className="inline-flex items-center gap-1 rounded-md border border-separator/70 bg-surface px-1.5 py-px text-[11px] text-muted">
                              <FolderIcon className="size-3 shrink-0" />
                              {issue.project.name}
                            </span>
                          ) : null}
                          {issue.labels.map(({ label }) => {
                            const color = label.color ?? "var(--muted)";

                            return (
                              <span
                                key={label.id}
                                className="inline-flex items-center gap-1 rounded-full border px-1.5 py-px text-[11px] font-medium leading-4 text-foreground/85"
                                style={{
                                  backgroundColor: `color-mix(in oklch, ${color} 12%, transparent)`,
                                  borderColor: `color-mix(in oklch, ${color} 30%, var(--separator))`,
                                }}
                              >
                                <span
                                  aria-hidden
                                  className="size-1.5 shrink-0 rounded-full"
                                  style={{ background: color }}
                                />
                                {label.name}
                              </span>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                      <TriageSuggest
                        apply={async (priority, suggestedLabels) => {
                          "use server";
                          const labelIds = labels
                            .filter((label) =>
                              suggestedLabels.some(
                                (name) =>
                                  name.toLowerCase() ===
                                  label.name.toLowerCase(),
                              ),
                            )
                            .map((label) => label.id);

                          await issuesService.updateIssue(
                            team.id,
                            issue.id,
                            { priority },
                            membership.role,
                            teamCtx.user.id,
                          );
                          const { prisma } = await import("@/lib/db");

                          await Promise.all(
                            labelIds.map((labelId) =>
                              prisma.issueLabel.upsert({
                                where: {
                                  issueId_labelId: {
                                    issueId: issue.id,
                                    labelId,
                                  },
                                },
                                create: { issueId: issue.id, labelId },
                                update: {},
                              }),
                            ),
                          );
                          redirect(`/t/${teamSlug}/triage`);
                        }}
                        suggest={async () => {
                          "use server";
                          // Uses the model when configured, keyword rules otherwise; only labels
                          // that exist in this team can come back.
                          const result = await suggestTriage(
                            issue.title,
                            issue.description ?? "",
                            labels.map((label) => label.name),
                          );

                          return {
                            priority: result.priority,
                            labels: result.labels,
                          };
                        }}
                      />

                      <div className="flex flex-wrap items-center gap-1.5">
                        <form
                          action={triageIssueAction.bind(
                            null,
                            teamSlug,
                            issue.id,
                            "accept",
                          )}
                        >
                          <Button size="sm" type="submit" variant="primary">
                            <CheckIcon className="mr-1 size-3.5" />
                            Accept
                          </Button>
                        </form>
                        <form
                          action={triageIssueAction.bind(
                            null,
                            teamSlug,
                            issue.id,
                            "snooze",
                          )}
                          className="flex items-center gap-1"
                        >
                          <select
                            aria-label="Snooze until"
                            className="h-7 rounded-md border border-separator bg-surface px-1.5 text-[12px]"
                            defaultValue="1h"
                            name="until"
                          >
                            <option value="1h">1 hour</option>
                            <option value="1d">Tomorrow 9 AM</option>
                            <option value="1w">Next week</option>
                          </select>
                          <Button size="sm" type="submit" variant="secondary">
                            <ClockIcon className="mr-1 size-3.5" />
                            Snooze
                          </Button>
                        </form>
                        <form
                          action={triageIssueAction.bind(
                            null,
                            teamSlug,
                            issue.id,
                            "duplicate",
                          )}
                          className="flex items-center gap-1"
                        >
                          <input
                            required
                            aria-label="Duplicate of issue number"
                            className="h-7 w-20 rounded-md border border-separator bg-surface px-2 text-[12px]"
                            name="canonical"
                            placeholder="ENG-12"
                          />
                          <Button size="sm" type="submit" variant="ghost">
                            Duplicate
                          </Button>
                        </form>
                        <form
                          action={triageIssueAction.bind(
                            null,
                            teamSlug,
                            issue.id,
                            "decline",
                          )}
                        >
                          <Button
                            className="text-danger-soft-foreground hover:bg-danger-soft hover:text-danger-soft-foreground"
                            size="sm"
                            type="submit"
                            variant="ghost"
                          >
                            <XMarkIcon className="mr-1 size-3.5" />
                            Decline
                          </Button>
                        </form>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Automation & Rules Sidebar */}
          {membership.role !== "GUEST" ? (
            <aside className="space-y-4">
              {/* Auto-triage rules */}
              <section className="space-y-3 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-[13px] font-semibold text-foreground">
                      Auto-triage rules
                    </h2>
                    <p className="text-[12px] text-muted">
                      First matching rule sets assignee, status, and label on
                      intake.
                    </p>
                  </div>
                  <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
                    {rules.length}
                  </span>
                </div>

                {rules.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-separator px-3 py-2.5 text-[12px] text-muted">
                    No rules yet — create the first one below. Unassigned issues
                    stay in the queue.
                  </p>
                ) : (
                  <ul className="divide-y divide-separator rounded-lg border border-separator bg-surface/50">
                    {rules.map((rule) => {
                      const matchText =
                        [
                          rule.titleContains
                            ? `title “${rule.titleContains}”`
                            : null,
                          rule.priority ? rule.priority.toLowerCase() : null,
                          rule.label?.name ?? null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Any issue";
                      const actionText =
                        [
                          rule.setAssignee
                            ? `Assign ${rule.setAssignee.name ?? rule.setAssignee.email}`
                            : null,
                          rule.setStatus
                            ? (STATUS_LABELS[rule.setStatus] ?? rule.setStatus)
                            : null,
                          rule.addLabel ? `+${rule.addLabel.name}` : null,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "No change";

                      return (
                        <li
                          key={rule.id}
                          className="flex items-center justify-between gap-2 px-3 py-2 text-[12px]"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <p
                              className="truncate font-medium text-foreground"
                              title={matchText}
                            >
                              {matchText}
                            </p>
                            <p className="truncate text-[11px] text-muted">
                              → {actionText}
                            </p>
                          </div>
                          <form action={removeRule}>
                            <input
                              name="ruleId"
                              type="hidden"
                              value={rule.id}
                            />
                            <Button
                              className="h-6 px-2 text-[11px] text-muted hover:text-danger"
                              size="sm"
                              type="submit"
                              variant="ghost"
                            >
                              Remove
                            </Button>
                          </form>
                        </li>
                      );
                    })}
                  </ul>
                )}

                <div className="border-t border-separator pt-3">
                  <TriageRulesForm
                    action={addRule}
                    labels={labelOptions}
                    members={memberOptions}
                  />
                </div>
              </section>

              {/* Status transition rules */}
              <section className="space-y-3 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="text-[13px] font-semibold text-foreground">
                      When status changes
                    </h2>
                    <p className="text-[12px] text-muted">
                      Auto-assign or label an issue when it moves to a status.
                    </p>
                  </div>
                  <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
                    {statusRuleList.length}
                  </span>
                </div>

                {statusRuleList.length > 0 ? (
                  <ul className="divide-y divide-separator rounded-lg border border-separator bg-surface/50">
                    {statusRuleList.map((rule) => (
                      <li
                        key={rule.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 text-[12px]"
                      >
                        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                          <StatusChip quiet status={rule.fromStatus} />
                          <span className="text-muted">→</span>
                          <span className="truncate text-foreground/85">
                            {[
                              rule.setAssignee
                                ? (rule.setAssignee.name ??
                                  rule.setAssignee.email)
                                : null,
                              rule.addLabel ? `+${rule.addLabel.name}` : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </div>
                        <form action={removeStatusRule}>
                          <input name="ruleId" type="hidden" value={rule.id} />
                          <Button
                            className="h-6 px-2 text-[11px] text-muted hover:text-danger"
                            size="sm"
                            type="submit"
                            variant="ghost"
                          >
                            Remove
                          </Button>
                        </form>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="rounded-lg border border-dashed border-separator px-3 py-2.5 text-[12px] text-muted">
                    No status rules yet — create one below.
                  </p>
                )}

                <form
                  action={async (formData) => {
                    "use server";
                    const value = (name: string) => {
                      const raw = String(formData.get(name) ?? "").trim();

                      return raw || null;
                    };

                    try {
                      await statusRules.createStatusRule(team.id, {
                        fromStatus: String(
                          formData.get("fromStatus") ?? "TODO",
                        ),
                        setAssigneeId: value("setAssigneeId"),
                        addLabelId: value("addLabelId"),
                      });
                    } catch {
                      // Needs a status plus an assignee or label.
                    }
                    redirect(`/t/${teamSlug}/triage`);
                  }}
                  className="grid gap-2.5 border-t border-separator pt-3 sm:grid-cols-2"
                >
                  <SelectField
                    className="sm:col-span-2"
                    defaultValue="TODO"
                    label="Status"
                    name="fromStatus"
                    options={STATUS_OPTIONS}
                    size="sm"
                  />
                  <SelectField
                    clearable
                    label="Assign"
                    name="setAssigneeId"
                    options={memberOptions}
                    placeholder="No change"
                    size="sm"
                  />
                  <SelectField
                    clearable
                    label="Add label"
                    name="addLabelId"
                    options={labelOptions}
                    placeholder="No label"
                    size="sm"
                  />
                  <div className="pt-0.5 sm:col-span-2">
                    <Button
                      className="h-7 text-[12px]"
                      size="sm"
                      type="submit"
                      variant="primary"
                    >
                      Add status rule
                    </Button>
                  </div>
                </form>
              </section>
            </aside>
          ) : null}
        </div>
      </div>
    </div>
  );
}
