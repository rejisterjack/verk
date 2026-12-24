"use client";

import type { Key } from "@heroui/react";
import type { DraftFields } from "@/lib/drafts";

import {
  Button,
  FieldError,
  Input,
  Label,
  Modal,
  TextArea,
  TextField,
  useOverlayState,
} from "@heroui/react";
import { parseDate } from "@internationalized/date";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { LabelChecklist } from "@/components/label-checklist";
import { SimilarIssuesHint } from "@/components/similar-issues-hint";
import { useTeamKey } from "@/components/team-key-provider";
import { DatePickerField } from "@/components/ui/date-picker-field";
import { SelectField } from "@/components/ui/select-field";
import { ComposerDraft } from "@/lib/composer-draft";
import { collectFiles, uploadIssueFiles } from "@/lib/composer-files";
import { formToDraftFields, isBlankDraft } from "@/lib/drafts";
import { saveDraftAction } from "@/lib/actions/drafts";
import { createIssueAction } from "@/lib/actions/issues";
import { estimateOptions, normalizeScale } from "@/lib/estimate-points";
import { PRIORITY_LABELS, STATUS_LABELS } from "@/lib/labels";
import { isOfflineEnabled } from "@/lib/offline/feature";
import { createIssueLocal } from "@/lib/offline/issue-repository";

type Opt = { id: string; name: string };
type Member = { id: string; name: string | null; email: string };
type LabelOpt = {
  id: string;
  name: string;
  color: string;
  group?: string | null;
};
type WorkflowOpt = { id: string; name: string; isDefault?: boolean };
type TemplateOpt = {
  labelIds?: string[];
  id: string;
  name: string;
  title: string;
  description: string;
  priority: string;
  estimate: string;
};

function RepeatFields({ defaults }: { defaults?: DraftFields }) {
  const [frequency, setFrequency] = useState(defaults?.repeatFrequency ?? "");
  const zone =
    defaults?.repeatZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const field =
    "rounded-md border border-separator bg-surface px-2 py-1.5 text-xs text-foreground";

  return (
    <div className="flex flex-wrap items-end gap-2 text-xs text-muted">
      <label className="grid gap-1">
        Repeat
        <select
          className={field}
          name="repeatFrequency"
          value={frequency}
          onChange={(event) => setFrequency(event.target.value)}
        >
          <option value="">Does not repeat</option>
          <option value="DAILY">Daily</option>
          <option value="WEEKLY">Weekly</option>
          <option value="MONTHLY">Monthly</option>
          <option value="YEARLY">Yearly</option>
        </select>
      </label>
      {frequency && (
        <>
          <input name="repeatZone" type="hidden" value={zone} />
          <label className="grid gap-1">
            Every (
            {frequency === "DAILY"
              ? "days"
              : frequency === "WEEKLY"
                ? "weeks"
                : frequency === "MONTHLY"
                  ? "months"
                  : "years"}
            )
            <input
              required
              className={field + " w-20"}
              defaultValue={defaults?.repeatEvery ?? 1}
              max={365}
              min={1}
              name="repeatEvery"
              type="number"
            />
          </label>
          <label className="grid gap-1">
            Next issue
            <input
              required
              className={field}
              defaultValue={defaults?.repeatAt}
              name="repeatAt"
              type="datetime-local"
            />
          </label>
          <label className="grid gap-1">
            End (optional)
            <input
              className={field}
              defaultValue={defaults?.repeatEnd}
              name="repeatEnd"
              type="datetime-local"
            />
          </label>
          <p className="basis-full">
            The first issue is created now. Future issues use {zone} time and
            copy the current title, description, priority, labels, project and
            assignee.
          </p>
        </>
      )}
    </div>
  );
}

export function CreateIssueForm({
  teamId,
  teamSlug,
  members,
  cycles,
  projects = [],
  milestones = [],
  labels = [],
  workflows = [],
  templates = [],
  estimateScale,
  hideTrigger = false,
  triggerLabel = "New issue",
}: {
  /** The team's estimate scale. Defaults to Fibonacci. */
  estimateScale?: string;
  teamId: string;
  teamSlug: string;
  members: Member[];
  cycles: Opt[];
  projects?: Opt[];
  milestones?: Opt[];
  labels?: LabelOpt[];
  workflows?: WorkflowOpt[];
  templates?: TemplateOpt[];
  hideTrigger?: boolean;
  triggerLabel?: string;
}) {
  const router = useRouter();
  const teamKey = useTeamKey(teamSlug);
  const session = useRef(new ComposerDraft());
  const [files, setFiles] = useState<File[]>([]);
  const [published, setPublished] = useState<{
    id: string;
    number: number;
  } | null>(null);
  const submitting = useRef(false);
  const modal = useOverlayState({
    onOpenChange(open) {
      if (!open && !submitting.current) {
        const active = session.current;

        void active.flush(writer(active));
      }
    },
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [templateId, setTemplateId] = useState<Key | null>(null);
  const [typedTitle, setTypedTitle] = useState("");
  const [draft, setDraft] = useState<{
    id: string;
    fields: DraftFields;
  } | null>(null);
  const [draftNote, setDraftNote] = useState<string | null>(null);
  const [labelSel, setLabelSel] = useState<Set<string>>(() => new Set());
  const formRef = useRef<HTMLFormElement>(null);
  // "Create more" keeps the composer open after a create, with the form cleared.
  const [createMore, setCreateMore] = useState(false);
  const [formRun, setFormRun] = useState(0);
  const template = templates.find(
    (item) => item.id === String(templateId ?? ""),
  );
  const prefill = draft?.fields;

  function validDate(value?: string) {
    if (!value) return null;
    try {
      return parseDate(value.slice(0, 10));
    } catch {
      return null;
    }
  }

  useEffect(() => {
    const openHandler = () => {
      if (modal.isOpen) return;
      session.current = new ComposerDraft();
      setFiles([]);
      setPublished(null);
      setTemplateId(null);
      setError(null);
      setDraft(null);
      setLabelSel(new Set());
      setTypedTitle("");
      setDraftNote(null);
      modal.open();
    };
    const resumeHandler = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string; fields: DraftFields }>)
        .detail;

      if (!detail || modal.isOpen) return;
      session.current = new ComposerDraft(detail.id || undefined);
      setFiles([]);
      setPublished(null);
      setDraft(detail);
      setLabelSel(new Set(detail.fields.labelIds ?? []));
      setTypedTitle(detail.fields.title ?? "");
      setTemplateId(null);
      setDraftNote(null);
      setError(null);
      modal.open();
    };

    // Only the global instance answers — the one mounted in the team layout,
    // without a trigger of its own. A page can mount a second form (an empty
    // board has its own "New issue"), and two forms opening at once stack two
    // modals that each make the other inert: a dialog nobody can type in. The
    // instance with a trigger opens through that trigger alone.
    if (!hideTrigger) {
      return;
    }

    window.addEventListener("verk:create-issue", openHandler);
    window.addEventListener("verk:resume-draft", resumeHandler);

    // Opened from an installed-app shortcut or "Share to Verk": `?new=1&title=…&description=…`.
    const params = new URLSearchParams(window.location.search);

    if (params.get("new") === "1") {
      const fields: DraftFields = {};
      const title = params.get("title");
      const description = params.get("description");

      if (title) fields.title = title.slice(0, 300);
      if (description) fields.description = description.slice(0, 20_000);
      resumeHandler(
        new CustomEvent("verk:resume-draft", { detail: { id: "", fields } }),
      );
      for (const key of ["new", "title", "description"]) params.delete(key);
      const rest = params.toString();

      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${rest ? `?${rest}` : ""}`,
      );
    }

    return () => {
      window.removeEventListener("verk:create-issue", openHandler);
      window.removeEventListener("verk:resume-draft", resumeHandler);
    };
  }, [modal, hideTrigger]);

  function writer(active: ComposerDraft) {
    return async (data: FormData, id?: string) => {
      try {
        if (!navigator.onLine && isOfflineEnabled()) {
          const { queueDraftLocal } =
            await import("@/lib/offline/issue-repository");

          await queueDraftLocal(teamId, formToDraftFields(data), id);
          if (active === session.current)
            setDraftNote("Draft queued for reconnection");

          return { id };
        }
        const result = await saveDraftAction(teamSlug, data, id);

        if ("error" in result) throw new Error(result.error);
        if (active === session.current) setDraftNote("Draft saved");

        return { id: result.id };
      } catch (err) {
        if (active === session.current)
          setDraftNote(
            err instanceof Error ? err.message : "Draft could not be saved",
          );

        return null;
      }
    };
  }

  function recordDraft(saveNow = false) {
    if (!formRef.current || submitting.current || published) return;
    const data = new FormData(formRef.current);
    const active = session.current;

    const unchanged = active.change(data, writer(active));

    if (unchanged) return;
    if (isBlankDraft(formToDraftFields(data))) {
      setDraftNote(saveNow ? "Add a title or description before saving" : null);

      return;
    }
    setDraftNote(
      navigator.onLine
        ? "Saving draft…"
        : "Offline — save the draft or close to queue it",
    );
    if (saveNow) void active.flush(writer(active));
  }

  function startNew() {
    session.current = new ComposerDraft();
    setFiles([]);
    setPublished(null);
    setError(null);
    setDraft(null);
    setDraftNote(null);
    setTypedTitle("");
    setLabelSel(new Set());
    setTemplateId(null);
    setFormRun((run) => run + 1);
  }
  function addFiles(incoming: File[]) {
    if (submitting.current || published) return;
    const result = collectFiles(files, incoming);

    setFiles(result.files);
    setError(result.errors.join(" ") || null);
  }

  return (
    <Modal state={modal}>
      {hideTrigger ? null : (
        <Button
          size="sm"
          onPress={() => {
            startNew();
            modal.open();
          }}
        >
          {triggerLabel}
        </Button>
      )}
      <Modal.Backdrop
        isDismissable={!pending}
        isKeyboardDismissDisabled={pending}
      >
        <Modal.Container scroll="inside" size="lg">
          <Modal.Dialog>
            {({ close }) => (
              <>
                {pending ? null : <Modal.CloseTrigger />}
                <Modal.Header>
                  <Modal.Heading className="text-[16px] font-semibold">
                    New issue
                  </Modal.Heading>
                </Modal.Header>
                <Modal.Body className="overflow-x-hidden">
                  <form
                    key={`${draft?.id ?? "new"}-${formRun}`}
                    ref={formRef}
                    className="flex min-w-0 flex-col gap-3"
                    onChange={(e) => {
                      if (e.target.name) queueMicrotask(() => recordDraft());
                    }}
                    onDragOver={(e) => {
                      if (e.dataTransfer.types.includes("Files"))
                        e.preventDefault();
                    }}
                    onDrop={(e) => {
                      if (e.dataTransfer.files.length) {
                        e.preventDefault();
                        addFiles(Array.from(e.dataTransfer.files));
                      }
                    }}
                    onKeyDownCapture={(e) => {
                      if (
                        e.nativeEvent.isComposing ||
                        !(e.ctrlKey || e.metaKey)
                      )
                        return;
                      if (e.key === "Enter") {
                        e.preventDefault();
                        if (!pending) e.currentTarget.requestSubmit();
                      }
                      if (e.key.toLowerCase() === "s") {
                        e.preventDefault();
                        recordDraft(true);
                      }
                    }}
                    onPaste={(e) => {
                      const incoming = Array.from(e.clipboardData.files);

                      if (incoming.length) {
                        e.preventDefault();
                        addFiles(incoming);
                      }
                    }}
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (submitting.current) return;
                      submitting.current = true;
                      setPending(true);
                      setError(null);
                      const form = e.currentTarget;
                      const formData = new FormData(form);
                      const named = (name: string) => {
                        const fromData = formData.get(name);

                        if (fromData != null && String(fromData).length > 0) {
                          return String(fromData);
                        }

                        return "";
                      };

                      const goOffline =
                        isOfflineEnabled() &&
                        typeof navigator !== "undefined" &&
                        !navigator.onLine;

                      try {
                        if (
                          goOffline &&
                          (files.length ||
                            named("parentIssue") ||
                            named("repeatFrequency") ||
                            published)
                        ) {
                          setError(
                            "Reconnect to submit a parent issue, recurrence or attachments. Files stay here until you close.",
                          );

                          return;
                        }
                        const savedId = await session.current.publish();

                        if (savedId) formData.set("draftId", savedId);
                        if (goOffline) {
                          const dueRaw = named("dueDate");
                          const local = await createIssueLocal(teamId, {
                            title:
                              named("title") ||
                              String(formData.get("title") ?? ""),
                            description: named("description"),
                            workflowStatusId: named("workflowStatusId"),
                            milestoneId: named("milestoneId"),
                            draftId: savedId,
                            status: named("status") || "BACKLOG",
                            priority: named("priority") || "NONE",
                            estimate: named("estimate") || "NONE",
                            startDate: named("startDate") || null,
                            dueDate: dueRaw || null,
                            assigneeId: named("assigneeId") || null,
                            cycleId: named("cycleId") || null,
                            projectId: named("projectId") || null,
                            labelIds: formData
                              .getAll("labelIds")
                              .map(String)
                              .filter(Boolean),
                          });

                          close();
                          setPending(false);
                          const href =
                            local.number != null
                              ? `/t/${teamSlug}/issues/${local.number}`
                              : `/t/${teamSlug}/issues/tmp/${local.id}`;

                          router.push(href);
                          router.refresh();

                          return;
                        }

                        const result =
                          published ??
                          (await createIssueAction(teamSlug, formData));

                        if ("error" in result || !result.id) {
                          setError(
                            "error" in result
                              ? (result.error ?? "Failed to create issue")
                              : "Failed to create issue",
                          );

                          return;
                        }
                        if (files.length) {
                          setPublished(result);
                          const { failed, errors } = await uploadIssueFiles(
                            teamId,
                            result.id,
                            files,
                          );

                          setFiles(failed);
                          if (failed.length) {
                            setError(
                              "Issue #" +
                                result.number +
                                " was created. " +
                                errors.join(" "),
                            );
                            router.refresh();

                            return;
                          }
                        }
                        startNew();
                        if (!createMore) {
                          close();
                          router.push(`/t/${teamSlug}/issues/${result.number}`);
                        }
                        router.refresh();
                      } catch (err) {
                        setError(
                          err instanceof Error
                            ? err.message
                            : "Failed to create issue",
                        );
                      } finally {
                        setPending(false);
                        submitting.current = false;
                      }
                    }}
                  >
                    <fieldset
                      className="flex min-w-0 flex-col gap-3"
                      disabled={pending || !!published}
                    >
                      {templates.length > 0 ? (
                        <SelectField
                          clearable
                          label="Template"
                          options={[
                            ...templates.map((item) => ({
                              id: item.id,
                              label: item.name,
                            })),
                          ]}
                          placeholder="None"
                          value={templateId}
                          onChange={(id) => {
                            const next = templates.find(
                              (row) => row.id === String(id ?? ""),
                            );
                            setTemplateId(id);
                            setTypedTitle(prefill?.title ?? next?.title ?? "");
                            setLabelSel((previous) => {
                              const selected = new Set(previous);
                              for (const value of template?.labelIds ?? [])
                                selected.delete(value);
                              for (const value of next?.labelIds ?? [])
                                selected.add(value);
                              return selected;
                            });
                          }}
                        />
                      ) : null}
                      <TextField
                        key={`${String(templateId)}-title`}
                        isRequired
                        defaultValue={prefill?.title ?? template?.title ?? ""}
                        name="title"
                        onChange={setTypedTitle}
                      >
                        <Label className="sr-only">Title</Label>
                        <Input
                          // eslint-disable-next-line jsx-a11y/no-autofocus -- focus title when create modal opens
                          autoFocus
                          className="min-h-8 border-0 bg-transparent px-0 text-sm font-semibold shadow-none"
                          placeholder="Issue title"
                        />
                        <FieldError />
                      </TextField>
                      <SimilarIssuesHint
                        teamId={teamId}
                        teamSlug={teamSlug}
                        title={typedTitle}
                      />
                      <TextField
                        key={`${String(templateId)}-description`}
                        defaultValue={
                          prefill?.description ?? template?.description ?? ""
                        }
                        name="description"
                      >
                        <Label className="sr-only">Description</Label>
                        <TextArea
                          className="border-0 bg-transparent px-0 shadow-none"
                          placeholder="Add description…"
                          rows={4}
                        />
                      </TextField>
                      <div className="grid gap-2 border-t border-separator pt-3 sm:grid-cols-2">
                        <SelectField
                          defaultValue={
                            prefill?.workflowStatusId ??
                            prefill?.status ??
                            workflows.find((row) => row.isDefault)?.id ??
                            workflows[0]?.id ??
                            "BACKLOG"
                          }
                          label="Status"
                          name={
                            workflows.length ? "workflowStatusId" : "status"
                          }
                          options={
                            workflows.length
                              ? workflows.map((workflow) => ({
                                  id: workflow.id,
                                  label: workflow.name,
                                }))
                              : Object.entries(STATUS_LABELS).map(
                                  ([id, label]) => ({ id, label }),
                                )
                          }
                        />
                        <SelectField
                          key={`${String(templateId)}-priority`}
                          defaultValue={
                            prefill?.priority ?? template?.priority ?? "NONE"
                          }
                          label="Priority"
                          name="priority"
                          options={Object.entries(PRIORITY_LABELS).map(
                            ([id, label]) => ({ id, label }),
                          )}
                        />
                        <SelectField
                          key={`${String(templateId)}-estimate`}
                          defaultValue={
                            prefill?.estimate ?? template?.estimate ?? "NONE"
                          }
                          label="Estimate"
                          name="estimate"
                          options={estimateOptions(
                            normalizeScale(estimateScale),
                            template?.estimate,
                          )}
                        />
                        <DatePickerField
                          defaultValue={validDate(prefill?.startDate)}
                          label="Start date"
                          name="startDate"
                        />
                        <DatePickerField
                          defaultValue={validDate(prefill?.dueDate)}
                          label="Due date"
                          name="dueDate"
                        />
                        <SelectField
                          clearable
                          defaultValue={prefill?.assigneeId}
                          label="Assignee"
                          name="assigneeId"
                          options={members.map((m) => ({
                            id: m.id,
                            label: m.name ?? m.email,
                          }))}
                          placeholder="Unassigned"
                        />
                        <SelectField
                          clearable
                          defaultValue={prefill?.cycleId}
                          label="Cycle"
                          name="cycleId"
                          options={cycles.map((c) => ({
                            id: c.id,
                            label: c.name,
                          }))}
                          placeholder="No cycle"
                        />
                        <SelectField
                          clearable
                          defaultValue={prefill?.projectId}
                          label="Project"
                          name="projectId"
                          options={projects.map((p) => ({
                            id: p.id,
                            label: p.name,
                          }))}
                          placeholder="No project"
                        />
                        <TextField
                          className="sm:col-span-2"
                          defaultValue={prefill?.parentIssue}
                          name="parentIssue"
                        >
                          <Label>Parent issue</Label>
                          <Input
                            autoComplete="off"
                            placeholder={`${teamKey}-12`}
                            variant="secondary"
                          />
                        </TextField>
                        <div className="sm:col-span-2">
                          <SelectField
                            clearable
                            defaultValue={prefill?.milestoneId}
                            label="Milestone"
                            name="milestoneId"
                            options={milestones.map((m) => ({
                              id: m.id,
                              label: m.name,
                            }))}
                            placeholder="No milestone"
                          />
                        </div>
                      </div>
                      {labels.length ? (
                        <LabelChecklist
                          labels={labels}
                          name="labelIds"
                          selected={labelSel}
                          onToggle={(id, checked) =>
                            setLabelSel((prev) => {
                              const next = new Set(prev);

                              if (checked) next.add(id);
                              else next.delete(id);

                              return next;
                            })
                          }
                        />
                      ) : null}
                      <RepeatFields defaults={prefill} />
                      <label className="text-xs text-muted">
                        Attach, paste or drop files · up to 10 MB each
                        <input
                          multiple
                          className="mt-1 block w-full"
                          type="file"
                          onChange={(e) => {
                            addFiles(Array.from(e.target.files ?? []));
                            e.target.value = "";
                          }}
                        />
                      </label>
                    </fieldset>
                    {files.length > 0 ? (
                      <div className="text-xs text-muted">
                        {published
                          ? "Only failed files are listed."
                          : "Files upload on creation and are excluded from saved drafts."}
                        {files.map((file, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-between gap-2"
                          >
                            <span className="truncate">{file.name}</span>
                            <Button
                              isDisabled={pending}
                              size="sm"
                              type="button"
                              variant="tertiary"
                              onPress={() =>
                                setFiles(files.filter((_, j) => i !== j))
                              }
                            >
                              Remove
                            </Button>
                          </div>
                        ))}
                      </div>
                    ) : null}
                    {error ? (
                      <p className="text-danger text-sm">{error}</p>
                    ) : null}
                    {draftNote && !published ? (
                      <p className="text-[12px] text-muted">{draftNote}</p>
                    ) : null}
                    {/* Sticky footer: the primary action stays visible while the
                        modal body scrolls — essential on phones where the form
                        exceeds the viewport. */}
                    <div className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t border-separator bg-overlay/95 pb-1 pt-3 backdrop-blur-md">
                      <label className="mr-auto flex cursor-pointer items-center gap-2 self-center text-[12px] text-muted">
                        <input
                          checked={createMore}
                          className="size-3.5 accent-[var(--accent)]"
                          type="checkbox"
                          onChange={(event) =>
                            setCreateMore(event.target.checked)
                          }
                        />
                        Create more
                      </label>
                      <Button
                        isDisabled={pending}
                        slot="close"
                        variant="tertiary"
                      >
                        {published ? "Close" : "Cancel"}
                      </Button>
                      <Button
                        aria-keyshortcuts="Control+S Meta+S"
                        isDisabled={pending || !!published}
                        type="button"
                        variant="secondary"
                        onPress={() => recordDraft(true)}
                      >
                        Save draft
                      </Button>
                      <Button
                        aria-keyshortcuts="Control+Enter Meta+Enter"
                        isDisabled={pending}
                        type="submit"
                      >
                        {pending
                          ? "Saving…"
                          : published
                            ? files.length
                              ? "Retry uploads"
                              : "Finish"
                            : "Create"}
                      </Button>
                    </div>
                  </form>
                </Modal.Body>
              </>
            )}
          </Modal.Dialog>
        </Modal.Container>
      </Modal.Backdrop>
    </Modal>
  );
}
