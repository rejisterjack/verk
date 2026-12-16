"use client";

import type { LocalIssue } from "@/lib/offline/db";
import type { IssueStatus } from "@/lib/generated/prisma/client";

import { parseDate } from "@internationalized/date";
import {
  Button,
  Calendar,
  Checkbox,
  DateField,
  DatePicker,
  Input,
  Label,
  Switch,
  TextField,
} from "@heroui/react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { IssueActivityList } from "@/components/issue-activity";
import { LabelChecklist } from "@/components/label-checklist";
import { FavoriteButton } from "@/components/favorite-button";
import { IssueAttachments } from "@/components/issue-attachments";
import { IssueSummary } from "@/components/issue-summary";
import { IssueLinks } from "@/components/issue-links";
import { MarkdownField } from "@/components/markdown-field";
import { IssueBranch } from "@/components/issue-branch";
import { IssueViewers } from "@/components/issue-viewers";
import { IssueComments } from "@/components/issue-comments";
import { IssueRelations } from "@/components/issue-relations";
import { IssueSubIssues } from "@/components/issue-sub-issues";
import { IssueReleaseField } from "@/components/issue-release-field";
import { ViewToolbar } from "@/components/page-header";
import { ConflictModal } from "@/components/pwa/conflict-modal";
import { ConfirmDelete } from "@/components/confirm-delete";
import { SelectField } from "@/components/ui/select-field";
import { SectionBoundary } from "@/components/ui/section-boundary";
import {
  archiveIssueAction,
  deleteIssueAction,
  restoreIssueAction,
  updateIssueAction,
} from "@/lib/actions/issues";
import {
  PRIORITY_LABELS,
  STATUS_LABELS,
  statusToWorkflowKey,
} from "@/lib/labels";
import { estimateOptions, normalizeScale } from "@/lib/estimate-points";
import { isOfflineEnabled } from "@/lib/offline/feature";
import {
  deleteIssueLocal,
  getLocalIssue,
  hydrateIssuesFromServer,
  subscribeIssues,
  updateIssueLocal,
  type ServerIssue,
} from "@/lib/offline/issue-repository";
import { issueKeys } from "@/lib/query-keys";
import { slaBreached, type SlaWindow } from "@/lib/sla";
import { issueKey } from "@/lib/utils";

type Member = { id: string; name: string | null; email: string };
type Opt = { id: string; name: string };
type LabelOpt = {
  id: string;
  name: string;
  color: string;
  group?: string | null;
};
type WorkflowOpt = { id: string; name: string; key?: string };

export function IssueEditor({
  teamId,
  teamSlug,
  issueNumber,
  tmpId,
  initialIssue,
  members,
  cycles,
  projects = [],
  milestones = [],
  labels = [],
  workflows = [],
  phases = [],
  initialLabelIds = [],
  readerIds = [],
  /** The human-readable agent brief for this issue, when the feature is on. */
  agentBriefHref,
  canDelete,
  archived = false,
  favorite = false,
  estimateScale,
  readOnly = false,
  currentUserId,
  slaHours,
  slaWindow,
  createdAt,
  githubRepo = null,
}: {
  teamId: string;
  teamSlug: string;
  issueNumber?: number;
  tmpId?: string;
  initialIssue: {
    id: string;
    number: number | null;
    title: string;
    description: string;
    status: string;
    priority: string;
    estimate?: string;
    startDate?: string | null;
    dueDate?: string | null;
    assigneeId: string | null;
    cycleId: string | null;
    projectId?: string | null;
    milestoneId?: string | null;
    workflowStatusId?: string | null;
    phaseId?: string | null;
    kind?: string;
    visibility?: "TEAM" | "RESTRICTED";
    revision: number;
  };
  members: Member[];
  cycles: Opt[];
  projects?: Opt[];
  milestones?: Opt[];
  labels?: LabelOpt[];
  workflows?: WorkflowOpt[];
  /** The issue's project phases, for the phase selector. */
  phases?: Opt[];
  initialLabelIds?: string[];
  /** Extra people who can see a restricted issue, besides the creator, assignee, and admins. */
  readerIds?: string[];
  /** Human-readable agent brief link; rendered in the toolbar when the feature is on. */
  agentBriefHref?: string | null;
  canDelete: boolean;
  /** The issue is in the archive. The page shows a banner and a Restore button. */
  archived?: boolean;
  /** Whether the signed-in user starred this issue. */
  favorite?: boolean;
  /** The team's estimate scale (`off`, `linear`, ...). Defaults to Fibonacci. */
  estimateScale?: string;
  readOnly?: boolean;
  currentUserId?: string;
  slaHours?: unknown;
  slaWindow?: SlaWindow;
  createdAt?: string | null;
  githubRepo?: string | null;
}) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [issue, setIssue] = useState(initialIssue);
  const [selectedLabels, setSelectedLabels] = useState<Set<string>>(
    () => new Set(initialLabelIds),
  );
  const [conflict, setConflict] = useState<LocalIssue | null>(null);
  const [pending, setPending] = useState(false);
  // Autosave bookkeeping: the form is read when a save actually starts (not in
  // the event that queued it), saves never overlap, and a change that arrives
  // mid-flight always gets exactly one trailing save.
  const formRef = useRef<HTMLFormElement>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queued = useRef(false);
  const running = useRef(false);
  const revisionRef = useRef(issue.revision);
  const [saveState, setSaveState] = useState<
    "saved" | "dirty" | "saving" | "error"
  >("saved");

  useEffect(() => {
    // Adopt a newer server revision (route refresh); never fall back to an
    // older one, or the next save would be rejected as a conflict.
    if (issue.revision > revisionRef.current) {
      revisionRef.current = issue.revision;
    }
  }, [issue.revision]);

  useEffect(
    () => () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    },
    [],
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOfflineEnabled()) return;

    void hydrateIssuesFromServer(teamId, [
      {
        ...initialIssue,
        number: initialIssue.number ?? 0,
        order: 0,
        teamId,
      } as ServerIssue,
    ]);

    const refresh = () => {
      void getLocalIssue(teamId, tmpId ?? issueNumber ?? initialIssue.id).then(
        (local) => {
          if (!local) return;
          setIssue({
            id: local.id,
            number: local.number,
            title: local.title,
            description: local.description,
            status: local.status,
            priority: local.priority,
            assigneeId: local.assigneeId,
            cycleId: local.cycleId,
            revision: local.revision,
            estimate: local.estimate ?? initialIssue.estimate,
            dueDate: local.dueDate ?? initialIssue.dueDate,
            projectId: local.projectId ?? initialIssue.projectId,
          });
          if (local.labelIds?.length) {
            setSelectedLabels(new Set(local.labelIds));
          }
          if (local.syncStatus === "conflict") setConflict(local);
        },
      );
    };

    const unsub = subscribeIssues(refresh);

    refresh();

    return unsub;
  }, [teamId, tmpId, issueNumber, initialIssue]);

  // Start a save just after React commits the field change: the hidden inputs
  // behind selects and checkboxes update after the change event fires.
  function requestSave() {
    if (readOnly) return;

    if (running.current || pending) {
      queued.current = true;
      setSaveState("dirty");

      return;
    }
    setSaveState("dirty");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveTimer.current = null;
      if (formRef.current) void onSave(new FormData(formRef.current));
    }, 120);
  }

  // Clear the in-flight flag, then run the one trailing save a mid-flight
  // change asked for.
  function settleSave() {
    setPending(false);
    running.current = false;
    if (!queued.current) return;
    queued.current = false;
    if (formRef.current) void onSave(new FormData(formRef.current));
  }

  async function onSave(formData: FormData) {
    if (readOnly) return;
    if (running.current) {
      queued.current = true;
      setSaveState("dirty");

      return;
    }
    running.current = true;
    setPending(true);
    setSaveState("saving");
    setError(null);
    formData.set("revision", String(revisionRef.current));
    formData.set("labelsTouched", "1");
    formData.delete("labelIds");
    for (const id of selectedLabels) formData.append("labelIds", id);

    const startRaw = String(formData.get("startDate") || "");
    const dueRaw = String(formData.get("dueDate") || "");
    const patch = {
      title: String(formData.get("title") ?? ""),
      description: String(formData.get("description") ?? ""),
      status: String(formData.get("status") ?? ""),
      priority: String(formData.get("priority") ?? ""),
      estimate: String(formData.get("estimate") ?? "NONE"),
      startDate: startRaw || null,
      dueDate: dueRaw || null,
      assigneeId: formData.get("assigneeId")
        ? String(formData.get("assigneeId"))
        : null,
      cycleId: formData.get("cycleId") ? String(formData.get("cycleId")) : null,
      projectId: formData.get("projectId")
        ? String(formData.get("projectId"))
        : null,
      // Phase and kind ride along with every save so offline edits preserve them.
      kind: formData.has("kind") ? String(formData.get("kind")) : undefined,
      phaseId: formData.has("phaseId")
        ? formData.get("phaseId")
          ? String(formData.get("phaseId"))
          : null
        : undefined,
    };

    const goOffline =
      isOfflineEnabled() &&
      typeof navigator !== "undefined" &&
      !navigator.onLine;

    if (goOffline) {
      await updateIssueLocal(teamId, issue.id, patch);
      const { setLabelsLocal } = await import("@/lib/offline/issue-repository");

      await setLabelsLocal(teamId, issue.id, [...selectedLabels]);
      setIssue((prev) => ({
        ...prev,
        ...patch,
        dueDate: patch.dueDate,
      }));
      settleSave();
      router.refresh();

      return;
    }

    if (issue.number == null) {
      setError("Issue not synced yet");
      setSaveState("error");
      settleSave();

      return;
    }

    const result = await updateIssueAction(teamSlug, issue.number, formData);

    if (result && "conflict" in result && result.conflict) {
      const server = (result.issue ?? {}) as Partial<typeof issue>;

      setConflict({
        id: issue.id,
        teamId,
        number: issue.number,
        title: String(server.title ?? issue.title),
        description: String(server.description ?? issue.description),
        status: String(server.status ?? issue.status),
        priority: String(server.priority ?? issue.priority),
        estimate: issue.estimate ?? "NONE",
        dueDate: issue.dueDate ?? null,
        order: 0,
        assigneeId: issue.assigneeId,
        cycleId: issue.cycleId,
        projectId: issue.projectId ?? null,
        creatorId: "",
        revision: Number(server.revision ?? issue.revision),
        updatedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(),
        syncStatus: "conflict",
        conflictLocal: {
          title: patch.title,
          description: patch.description,
          status: patch.status,
          priority: patch.priority,
        },
      });
      if (typeof server.revision === "number") {
        revisionRef.current = server.revision as number;
        setIssue((prev) => ({ ...prev, revision: server.revision as number }));
      }
      setSaveState("error");
    } else if (result?.error) {
      setError(result.error);
      setSaveState("error");
    } else if (result?.ok) {
      if (typeof result.revision === "number") {
        revisionRef.current = result.revision;
      }
      setSaveState("saved");
      // The action no longer waits to re-render this page; refresh in the
      // background so its server-rendered parts catch up.
      router.refresh();
      // Activity, comments and links read from the query cache: refresh those
      // now, rather than when the page re-render lands.
      void queryClient.invalidateQueries({
        queryKey: issueKeys.all(issue.id),
      });
    }
    settleSave();
  }

  async function onDelete() {
    if (isOfflineEnabled()) {
      await deleteIssueLocal(teamId, issue.id);
      router.push(`/t/${teamSlug}/issues`);
      router.refresh();

      return;
    }
    if (issue.number != null) {
      await deleteIssueAction(teamSlug, issue.number);
    }
  }

  async function onArchiveToggle() {
    if (issue.number == null || pending) return;
    setPending(true);
    setError(null);
    const result = archived
      ? await restoreIssueAction(teamSlug, issue.number)
      : await archiveIssueAction(teamSlug, issue.number);

    setPending(false);
    if (result && "error" in result && result.error) {
      setError(result.error);

      return;
    }
    if (!archived) router.push(`/t/${teamSlug}/issues`);
    router.refresh();
  }

  const dueValue = issue.dueDate ? issue.dueDate.slice(0, 10) : "";
  const statusDefault = (() => {
    if (!workflows.length) return issue.status;
    if (
      issue.workflowStatusId &&
      workflows.some((w) => w.id === issue.workflowStatusId)
    ) {
      return issue.workflowStatusId;
    }
    const key = statusToWorkflowKey(issue.status as IssueStatus);

    return (
      workflows.find((w) => w.key === key)?.id ??
      workflows[0]?.id ??
      issue.status
    );
  })();

  return (
    <div className="flex min-h-full flex-col">
      <ViewToolbar
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {agentBriefHref ? (
              <a
                className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                href={agentBriefHref}
              >
                Agent brief →
              </a>
            ) : null}
            {readOnly ? (
              <span className="text-[12px] text-muted">View only</span>
            ) : (
              <span
                aria-live="polite"
                className="text-[12px] text-muted"
                data-save-state={pending ? "saving" : saveState}
              >
                {pending
                  ? "Saving…"
                  : saveState === "dirty"
                    ? "Unsaved changes"
                    : error
                      ? "Error"
                      : "Saved"}
              </span>
            )}
            {issue.number != null ? (
              <FavoriteButton
                className="size-7 min-w-0 rounded-md text-muted hover:text-foreground"
                initial={favorite}
                kind="issue"
                targetId={issue.id}
                teamSlug={teamSlug}
              />
            ) : null}
            {!readOnly ? (
              <Button
                className="h-7 px-2.5 text-[12px] font-medium"
                isDisabled={pending}
                size="sm"
                type="button"
                variant="secondary"
                onPress={onArchiveToggle}
              >
                {archived ? "Restore" : "Archive"}
              </Button>
            ) : null}
            {canDelete && !readOnly ? (
              <ConfirmDelete
                prompt="Delete this issue? This cannot be undone."
                size="sm"
                triggerClassName="h-7 px-2.5 text-[12px] font-medium"
                onConfirm={() => void onDelete()}
              />
            ) : null}
          </div>
        }
        description={`${issueKey(teamSlug, issue.number)}${
          createdAt &&
          slaBreached(
            issue.priority,
            issue.status,
            new Date(createdAt),
            slaHours,
            new Date(),
            slaWindow,
          )
            ? " · SLA"
            : ""
        }`}
        title={issue.title}
      />

      <form
        ref={formRef}
        className="grid flex-1 gap-0 lg:grid-cols-[minmax(0,1fr)_16rem]"
        onBlur={(e) => {
          if (readOnly) return;
          const related = e.relatedTarget as Node | null;

          if (related && e.currentTarget.contains(related)) return;
          requestSave();
        }}
        onChange={(e) => {
          if (readOnly) return;
          const target = e.target as HTMLElement;

          // Text fields save on blur; selects and checkboxes save at once.
          if (
            target.tagName === "SELECT" ||
            target.getAttribute("role") === "combobox" ||
            target.getAttribute("type") === "checkbox"
          ) {
            requestSave();
          }
        }}
        onSubmit={(e) => {
          // Enter inside a text field saves; it must never submit natively.
          e.preventDefault();
          requestSave();
        }}
      >
        <input name="labelsTouched" type="hidden" value="1" />
        <input name="revision" type="hidden" value={issue.revision} />
        <div className="flex flex-col gap-4 border-separator px-4 py-4 lg:border-r">
          <TextField
            key={issue.title + issue.revision}
            fullWidth
            isRequired
            defaultValue={issue.title}
            isReadOnly={readOnly}
            name="title"
          >
            <Label className="sr-only">Title</Label>
            <Input
              className="border-0 bg-transparent px-0 text-[16px] font-semibold tracking-tight shadow-none"
              onKeyDown={(e) => {
                // The title is a single line: Enter saves instead of doing nothing.
                if (e.key === "Enter") {
                  e.preventDefault();
                  requestSave();
                }
              }}
            />
          </TextField>
          <MarkdownField
            defaultValue={issue.description}
            name="description"
            readOnly={readOnly}
          />
          {error ? <p className="text-sm text-danger">{error}</p> : null}
          {!readOnly ? (
            <>
              <SectionBoundary title="Sub-issues">
                <IssueSubIssues
                  issueId={issue.id}
                  teamId={teamId}
                  teamSlug={teamSlug}
                />
              </SectionBoundary>
              <SectionBoundary title="Relations">
                <IssueRelations
                  issueId={issue.id}
                  teamId={teamId}
                  teamSlug={teamSlug}
                />
              </SectionBoundary>
              <SectionBoundary title="Links">
                <IssueLinks issueId={issue.id} teamId={teamId} />
              </SectionBoundary>
              <SectionBoundary title="Summary">
                <IssueSummary issueId={issue.id} teamId={teamId} />
              </SectionBoundary>
              <SectionBoundary title="Attachments">
                <IssueAttachments
                  issueId={issue.id}
                  readOnly={readOnly}
                  teamId={teamId}
                />
              </SectionBoundary>
            </>
          ) : null}
          <SectionBoundary title="Activity">
            <IssueActivityList issueId={issue.id} teamId={teamId} />
          </SectionBoundary>
          <SectionBoundary title="Comments">
            <IssueComments
              currentUserId={currentUserId}
              issueId={issue.id}
              teamId={teamId}
            />
          </SectionBoundary>
        </div>

        <aside
          data-compact-form
          className={`flex flex-col gap-2.5 border-t border-separator bg-surface/40 px-4 py-4 text-[12px] lg:border-t-0 lg:px-3.5 ${
            readOnly ? "pointer-events-none opacity-80" : ""
          }`}
        >
          <SelectField
            key={"s" + statusDefault}
            isRequired
            defaultValue={statusDefault}
            label="Status"
            name={workflows.length ? "workflowStatusId" : "status"}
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
          />
          <SelectField
            key={"p" + issue.priority}
            isRequired
            defaultValue={issue.priority}
            label="Priority"
            name="priority"
            options={Object.entries(PRIORITY_LABELS).map(([id, label]) => ({
              id,
              label,
            }))}
            size="sm"
          />
          <SelectField
            key={"k" + (issue.kind ?? "TASK")}
            defaultValue={issue.kind ?? "TASK"}
            label="Kind"
            name="kind"
            options={[
              { id: "TASK", label: "Task" },
              { id: "FEATURE", label: "Feature" },
            ]}
            size="sm"
          />
          {phases && phases.length > 0 ? (
            <SelectField
              key={"ph" + (issue.phaseId ?? "")}
              defaultValue={issue.phaseId ?? ""}
              label="Phase"
              name="phaseId"
              options={[
                { id: "", label: "No phase" },
                ...phases.map((phase) => ({ id: phase.id, label: phase.name })),
              ]}
              size="sm"
            />
          ) : null}
          <SelectField
            defaultValue={issue.estimate ?? "NONE"}
            label="Estimate"
            name="estimate"
            options={estimateOptions(
              normalizeScale(estimateScale),
              issue.estimate,
            )}
            size="sm"
          />
          <DatePicker
            aria-label="Start date"
            className="w-full"
            defaultValue={
              issue.startDate ? parseDate(issue.startDate.slice(0, 10)) : null
            }
            isReadOnly={readOnly}
            name="startDate"
          >
            <Label className="!text-[12px] !font-medium !text-muted">
              Start date
            </Label>
            <DateField.Group className="!h-7 !min-h-7 !max-h-7 !overflow-hidden !px-2.5 !py-0 !text-[12px]">
              <DateField.Input className="!h-7 !min-h-0 !py-0 !text-[12px]">
                {(segment) => <DateField.Segment segment={segment} />}
              </DateField.Input>
              <DateField.Suffix>
                <DatePicker.Trigger className="!size-6">
                  <DatePicker.TriggerIndicator />
                </DatePicker.Trigger>
              </DateField.Suffix>
            </DateField.Group>
            <DatePicker.Popover>
              <Calendar aria-label="Choose start date">
                <Calendar.Header>
                  <Calendar.Heading />
                  <Calendar.NavButton slot="previous" />
                  <Calendar.NavButton slot="next" />
                </Calendar.Header>
                <Calendar.Grid>
                  <Calendar.GridHeader>
                    {(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}
                  </Calendar.GridHeader>
                  <Calendar.GridBody>
                    {(date) => <Calendar.Cell date={date} />}
                  </Calendar.GridBody>
                </Calendar.Grid>
              </Calendar>
            </DatePicker.Popover>
          </DatePicker>
          <DatePicker
            aria-label="Due date"
            className="w-full"
            defaultValue={dueValue ? parseDate(dueValue) : null}
            isReadOnly={readOnly}
            name="dueDate"
          >
            <Label className="!text-[12px] !font-medium !text-muted">
              Due date
            </Label>
            <DateField.Group className="!h-7 !min-h-7 !max-h-7 !overflow-hidden !px-2.5 !py-0 !text-[12px]">
              <DateField.Input className="!h-7 !min-h-0 !py-0 !text-[12px]">
                {(segment) => <DateField.Segment segment={segment} />}
              </DateField.Input>
              <DateField.Suffix>
                <DatePicker.Trigger className="!size-6">
                  <DatePicker.TriggerIndicator />
                </DatePicker.Trigger>
              </DateField.Suffix>
            </DateField.Group>
            <DatePicker.Popover>
              <Calendar aria-label="Choose due date">
                <Calendar.Header>
                  <Calendar.Heading />
                  <Calendar.NavButton slot="previous" />
                  <Calendar.NavButton slot="next" />
                </Calendar.Header>
                <Calendar.Grid>
                  <Calendar.GridHeader>
                    {(day) => <Calendar.HeaderCell>{day}</Calendar.HeaderCell>}
                  </Calendar.GridHeader>
                  <Calendar.GridBody>
                    {(date) => <Calendar.Cell date={date} />}
                  </Calendar.GridBody>
                </Calendar.Grid>
              </Calendar>
            </DatePicker.Popover>
          </DatePicker>
          <SelectField
            clearable
            defaultValue={issue.assigneeId ?? undefined}
            label="Assignee"
            name="assigneeId"
            options={members.map((m) => ({
              id: m.id,
              label: m.name ?? m.email,
            }))}
            placeholder="Unassigned"
            size="sm"
          />
          <SelectField
            clearable
            defaultValue={issue.cycleId ?? undefined}
            label="Cycle"
            name="cycleId"
            options={cycles.map((c) => ({ id: c.id, label: c.name }))}
            placeholder="No cycle"
            size="sm"
          />
          <SelectField
            clearable
            defaultValue={issue.projectId ?? undefined}
            label="Project"
            name="projectId"
            options={projects.map((p) => ({ id: p.id, label: p.name }))}
            placeholder="No project"
            size="sm"
          />
          {githubRepo && issue.number != null ? (
            <IssueBranch
              githubRepo={githubRepo}
              number={issue.number}
              teamId={teamId}
              teamSlug={teamSlug}
              title={issue.title}
            />
          ) : null}
          <IssueViewers issueId={issue.id} teamId={teamId} />
          <IssueReleaseField issueId={issue.id} teamId={teamId} />
          <SelectField
            clearable
            defaultValue={issue.milestoneId ?? undefined}
            label="Milestone"
            name="milestoneId"
            options={milestones.map((m) => ({ id: m.id, label: m.name }))}
            placeholder="No milestone"
            size="sm"
          />
          {labels.length ? (
            <LabelChecklist
              labels={labels}
              selected={selectedLabels}
              onToggle={(id, checked) => {
                if (readOnly) return;
                setSelectedLabels((prev) => {
                  const next = new Set(prev);

                  if (checked) next.add(id);
                  else next.delete(id);

                  return next;
                });
              }}
            />
          ) : null}
          {readOnly ? (
            <p className="text-sm text-muted">
              Visibility:{" "}
              {issue.visibility === "RESTRICTED" ? "Restricted" : "Team"}
            </p>
          ) : (
            <SelectField
              defaultValue={issue.visibility ?? "TEAM"}
              label="Visibility"
              name="visibility"
              options={[
                { id: "TEAM", label: "Team" },
                { id: "RESTRICTED", label: "Restricted" },
              ]}
              size="sm"
            />
          )}
          {readOnly ? null : (
            <input name="readersTouched" type="hidden" value="1" />
          )}
          <fieldset className="flex flex-col gap-1.5 text-[12px]">
            <legend className="text-[12px] font-medium text-muted">
              Extra readers
            </legend>
            {members
              .filter((member) => member.id !== currentUserId)
              .map((member) => (
                <Checkbox
                  key={member.id}
                  defaultSelected={readerIds.includes(member.id)}
                  id={`reader-${member.id}`}
                  isDisabled={readOnly}
                  name="readerIds"
                  value={member.id}
                >
                  <Checkbox.Content>
                    <Checkbox.Control>
                      <Checkbox.Indicator />
                    </Checkbox.Control>
                    <Label className="!text-[12px] !font-normal text-foreground">
                      {member.name ?? member.email}
                    </Label>
                  </Checkbox.Content>
                </Checkbox>
              ))}
          </fieldset>
          {!readOnly ? (
            <SubscribeToggle issueId={issue.id} teamId={teamId} />
          ) : null}
        </aside>
      </form>

      {conflict ? (
        <ConflictModal
          issue={conflict}
          teamId={teamId}
          onClose={() => setConflict(null)}
          onKeepMine={
            conflict.creatorId === ""
              ? async () => {
                  const local = conflict.conflictLocal;
                  const fd = new FormData();

                  fd.set("title", String(local?.title ?? conflict.title));
                  fd.set(
                    "description",
                    String(local?.description ?? conflict.description),
                  );
                  fd.set("status", String(local?.status ?? conflict.status));
                  fd.set(
                    "priority",
                    String(local?.priority ?? conflict.priority),
                  );
                  fd.set("revision", String(conflict.revision));
                  if (issue.number != null) {
                    await updateIssueAction(teamSlug, issue.number, fd);
                  }
                  router.refresh();
                }
              : undefined
          }
          onKeepServer={
            conflict.creatorId === ""
              ? async () => {
                  setIssue((prev) => ({
                    ...prev,
                    title: conflict.title,
                    description: conflict.description,
                    status: conflict.status,
                    priority: conflict.priority,
                    revision: conflict.revision,
                  }));
                  router.refresh();
                }
              : undefined
          }
        />
      ) : null}
    </div>
  );
}

function SubscribeToggle({
  teamId,
  issueId,
}: {
  teamId: string;
  issueId: string;
}) {
  const [on, setOn] = useState(false);

  useEffect(() => {
    void fetch(`/api/teams/${teamId}/issues/${issueId}/subscription`, {
      credentials: "same-origin",
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) setOn(Boolean(data.subscribed));
      });
  }, [teamId, issueId]);

  return (
    <Switch
      className="mt-2"
      id={`subscribe-${issueId}`}
      isSelected={on}
      onChange={(selected) => {
        setOn(selected);
        void import("@/lib/offline/resource-repository").then(
          async ({ queueSubscriptionState }) => {
            const queued = await queueSubscriptionState({
              teamId,
              issueId,
              subscribed: selected,
            });

            if (!queued) {
              const response = await fetch(
                `/api/teams/${teamId}/issues/${issueId}/subscription`,
                {
                  method: selected ? "POST" : "DELETE",
                  credentials: "same-origin",
                },
              );

              if (!response.ok) setOn(!selected);
            }
          },
        );
      }}
    >
      <Switch.Control>
        <Switch.Thumb />
      </Switch.Control>
      <Switch.Content>
        <Label className="!text-[12px] !font-medium text-muted">
          {on ? "Subscribed" : "Subscribe"}
        </Label>
      </Switch.Content>
    </Switch>
  );
}
