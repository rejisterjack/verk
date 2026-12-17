"use client";

import type { IssueStatus, Priority } from "@/lib/generated/prisma/client";

import {
  ArrowTopRightOnSquareIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { Button } from "@heroui/react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";

import { MarkdownBody } from "@/components/markdown-body";
import { SelectField } from "@/components/ui/select-field";
import {
  ESTIMATE_LABELS,
  PRIORITY_LABELS,
  STATUS_LABELS,
  statusToWorkflowKey,
} from "@/lib/labels";
import { useTeamKey } from "@/components/team-key-provider";
import { formatIssueKey } from "@/lib/team-key";

export type PeekIssue = {
  id: string;
  number: number | null;
  title: string;
  description?: string;
  status: IssueStatus;
  priority: Priority;
  workflowStatusId?: string | null;
  assigneeId?: string | null;
  assignee?: {
    id?: string;
    name: string | null;
    email: string;
    image?: string | null;
  } | null;
  labels?: { id: string; name: string; color: string | null }[];
  dueDate?: string | Date | null;
  estimate?: string | null;
  projectName?: string | null;
};

type PeekWorkflow = { id: string; name: string; key?: string };
type PeekMember = { id: string; name: string | null; email: string };

export function IssuePeek({
  issue,
  teamSlug,
  teamId,
  workflows = [],
  members = [],
  onClose,
  onUpdated,
  onPrev,
  onNext,
  positionLabel,
}: {
  issue: PeekIssue | null;
  teamSlug: string;
  teamId?: string;
  workflows?: PeekWorkflow[];
  members?: PeekMember[];
  onClose: () => void;
  onUpdated?: (issueId: string, patch: Record<string, unknown>) => void;
  onPrev?: () => void;
  onNext?: () => void;
  positionLabel?: string;
}) {
  const router = useRouter();
  const teamKey = useTeamKey(teamSlug);

  if (!issue) return null;

  const href =
    issue.number != null
      ? `/t/${teamSlug}/issues/${issue.number}`
      : `/t/${teamSlug}/issues/tmp/${issue.id}`;

  const statusDefault = (() => {
    if (!workflows.length) return issue.status;
    if (
      issue.workflowStatusId &&
      workflows.some((workflow) => workflow.id === issue.workflowStatusId)
    ) {
      return issue.workflowStatusId;
    }
    const key = statusToWorkflowKey(issue.status);

    return (
      workflows.find((workflow) => workflow.key === key)?.id ??
      workflows[0]?.id ??
      issue.status
    );
  })();

  const formattedDue = issue.dueDate
    ? new Date(issue.dueDate).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : null;

  const estimateLabel =
    issue.estimate && issue.estimate !== "NONE"
      ? (ESTIMATE_LABELS[issue.estimate as keyof typeof ESTIMATE_LABELS] ??
        issue.estimate)
      : null;

  async function patchIssue(body: Record<string, unknown>) {
    if (!teamId || !issue) return;
    onUpdated?.(issue.id, body);
    await fetch(`/api/teams/${teamId}/issues/${issue.id}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    router.refresh();
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <button
        aria-label="Close peek drawer"
        className="absolute inset-0 bg-black/20 backdrop-blur-[1px]"
        type="button"
        onClick={onClose}
      />
      <div
        aria-label={`Peek ${formatIssueKey(teamKey, issue.number)}`}
        className="relative z-10 flex h-full w-full max-w-2xl border-l border-separator bg-background shadow-2xl animate-in slide-in-from-right duration-150"
        role="dialog"
      >
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-separator px-4">
            <div className="flex items-center gap-2">
              <NextLink
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[12px] font-medium text-muted transition-colors hover:bg-default hover:text-accent"
                href={href}
              >
                <span>{formatIssueKey(teamKey, issue.number)}</span>
                <ArrowTopRightOnSquareIcon className="size-3.5" />
              </NextLink>
              {positionLabel ? (
                <span className="text-[11px] tabular-nums text-muted">
                  {positionLabel}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-1">
              {onPrev || onNext ? (
                <div className="mr-1 flex items-center gap-0.5 rounded-md border border-separator/80 p-0.5">
                  <Button
                    isIconOnly
                    aria-label="Previous issue"
                    className="h-6 w-6 min-w-0 text-muted"
                    isDisabled={!onPrev}
                    size="sm"
                    variant="ghost"
                    onPress={onPrev}
                  >
                    <ChevronUpIcon className="size-3.5" />
                  </Button>
                  <Button
                    isIconOnly
                    aria-label="Next issue"
                    className="h-6 w-6 min-w-0 text-muted"
                    isDisabled={!onNext}
                    size="sm"
                    variant="ghost"
                    onPress={onNext}
                  >
                    <ChevronDownIcon className="size-3.5" />
                  </Button>
                </div>
              ) : null}
              <Button
                isIconOnly
                aria-label="Close peek"
                className="h-7 w-7 min-w-0 text-muted"
                size="sm"
                variant="ghost"
                onPress={onClose}
              >
                <XMarkIcon className="size-4" />
              </Button>
            </div>
          </div>
          <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 verk-scroll-thin">
            <h2 className="text-[18px] font-semibold leading-snug tracking-tight text-foreground">
              {issue.title}
            </h2>
            <div className="mt-4 text-[14px] leading-relaxed text-foreground/90">
              {issue.description?.trim() ? (
                <MarkdownBody text={issue.description} />
              ) : (
                <p className="italic text-muted">No description provided.</p>
              )}
            </div>

            {teamId ? (
              <div className="mt-6 space-y-3 border-t border-separator pt-4 sm:hidden">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                  Properties
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <SelectField
                    label="Status"
                    options={
                      workflows.length
                        ? workflows.map((workflow) => ({
                            id: workflow.id,
                            label: workflow.name,
                          }))
                        : Object.entries(STATUS_LABELS).map(([id, label]) => ({
                            id,
                            label,
                          }))
                    }
                    size="sm"
                    value={statusDefault}
                    onChange={(key) => {
                      if (key == null) return;
                      const value = String(key);

                      void patchIssue(
                        workflows.length
                          ? { workflowStatusId: value }
                          : { status: value },
                      );
                    }}
                  />
                  <SelectField
                    label="Priority"
                    options={Object.entries(PRIORITY_LABELS).map(
                      ([id, label]) => ({
                        id,
                        label,
                      }),
                    )}
                    size="sm"
                    value={issue.priority}
                    onChange={(key) => {
                      if (key == null) return;
                      void patchIssue({ priority: String(key) });
                    }}
                  />
                  {members.length ? (
                    <div className="col-span-2">
                      <SelectField
                        clearable
                        label="Assignee"
                        options={members.map((m) => ({
                          id: m.id,
                          label: m.name ?? m.email,
                        }))}
                        placeholder="Unassigned"
                        size="sm"
                        value={issue.assigneeId ?? issue.assignee?.id ?? null}
                        onChange={(key) => {
                          void patchIssue({
                            assigneeId: key == null ? null : String(key),
                          });
                        }}
                      />
                    </div>
                  ) : null}
                </div>
                {(issue.labels?.length ||
                  issue.projectName ||
                  estimateLabel ||
                  formattedDue) && (
                  <div className="grid grid-cols-2 gap-2.5 pt-1 text-[12px]">
                    {issue.projectName ? (
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                          Project
                        </p>
                        <p
                          className="mt-0.5 truncate font-medium text-foreground"
                          title={issue.projectName}
                        >
                          {issue.projectName}
                        </p>
                      </div>
                    ) : null}
                    {estimateLabel ? (
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                          Estimate
                        </p>
                        <p className="mt-0.5 font-medium text-foreground">
                          {estimateLabel}
                        </p>
                      </div>
                    ) : null}
                    {formattedDue ? (
                      <div>
                        <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                          Due date
                        </p>
                        <p className="mt-0.5 font-medium text-foreground">
                          {formattedDue}
                        </p>
                      </div>
                    ) : null}
                    {issue.labels?.length ? (
                      <div className="col-span-2">
                        <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                          Labels
                        </p>
                        <div className="mt-1 flex flex-wrap gap-1">
                          {issue.labels.map((label) => (
                            <span
                              key={label.id}
                              className="inline-flex items-center gap-1 rounded-full border border-separator px-2 py-0.5 text-[11px] text-foreground"
                            >
                              <span
                                aria-hidden
                                className="size-1.5 rounded-full"
                                style={{
                                  background: label.color ?? "var(--muted)",
                                }}
                              />
                              <span>{label.name}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}
          </div>
          <div className="flex items-center justify-end gap-2 border-t border-separator bg-surface/40 px-4 py-2.5 sm:justify-between sm:px-5">
            <span className="hidden text-[11px] text-muted sm:inline">
              Press{" "}
              <kbd className="rounded border border-separator px-1">Enter</kbd>{" "}
              to open full issue
            </span>
            <NextLink
              className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-[12px] font-medium text-accent-foreground transition-opacity hover:opacity-90"
              href={href}
            >
              <span>Open full issue</span>
              <ArrowTopRightOnSquareIcon className="size-3.5" />
            </NextLink>
          </div>
        </div>
        {teamId ? (
          <aside className="hidden w-56 shrink-0 flex-col gap-4 border-l border-separator bg-surface/50 px-3.5 py-3.5 sm:flex">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
              Properties
            </p>
            <div className="flex flex-col gap-3">
              <SelectField
                label="Status"
                options={
                  workflows.length
                    ? workflows.map((workflow) => ({
                        id: workflow.id,
                        label: workflow.name,
                      }))
                    : Object.entries(STATUS_LABELS).map(([id, label]) => ({
                        id,
                        label,
                      }))
                }
                size="sm"
                value={statusDefault}
                onChange={(key) => {
                  if (key == null) return;
                  const value = String(key);

                  void patchIssue(
                    workflows.length
                      ? { workflowStatusId: value }
                      : { status: value },
                  );
                }}
              />
              <SelectField
                label="Priority"
                options={Object.entries(PRIORITY_LABELS).map(([id, label]) => ({
                  id,
                  label,
                }))}
                size="sm"
                value={issue.priority}
                onChange={(key) => {
                  if (key == null) return;
                  void patchIssue({ priority: String(key) });
                }}
              />
              {members.length ? (
                <SelectField
                  clearable
                  label="Assignee"
                  options={members.map((m) => ({
                    id: m.id,
                    label: m.name ?? m.email,
                  }))}
                  placeholder="Unassigned"
                  size="sm"
                  value={issue.assigneeId ?? issue.assignee?.id ?? null}
                  onChange={(key) => {
                    void patchIssue({
                      assigneeId: key == null ? null : String(key),
                    });
                  }}
                />
              ) : null}
            </div>
            {(issue.labels?.length ||
              issue.projectName ||
              estimateLabel ||
              formattedDue) && (
              <div className="space-y-2.5 border-t border-separator/70 pt-3 text-[12px]">
                {issue.projectName ? (
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                      Project
                    </p>
                    <p
                      className="mt-0.5 truncate font-medium text-foreground"
                      title={issue.projectName}
                    >
                      {issue.projectName}
                    </p>
                  </div>
                ) : null}
                {estimateLabel ? (
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                      Estimate
                    </p>
                    <p className="mt-0.5 font-medium text-foreground">
                      {estimateLabel}
                    </p>
                  </div>
                ) : null}
                {formattedDue ? (
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                      Due date
                    </p>
                    <p className="mt-0.5 font-medium text-foreground">
                      {formattedDue}
                    </p>
                  </div>
                ) : null}
                {issue.labels?.length ? (
                  <div>
                    <p className="text-[11px] font-medium uppercase tracking-wide text-muted">
                      Labels
                    </p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {issue.labels.map((label) => (
                        <span
                          key={label.id}
                          className="inline-flex items-center gap-1 rounded-full border border-separator px-2 py-0.5 text-[11px] text-foreground"
                        >
                          <span
                            aria-hidden
                            className="size-1.5 rounded-full"
                            style={{
                              background: label.color ?? "var(--muted)",
                            }}
                          />
                          <span>{label.name}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
