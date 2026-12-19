"use client";

import {
  ArrowTopRightOnSquareIcon,
  BookmarkIcon,
  PencilSquareIcon,
  PlusIcon,
  QueueListIcon,
  TrashIcon,
  ViewColumnsIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { BookmarkIcon as BookmarkSolidIcon } from "@heroicons/react/24/solid";
import { Button, Checkbox, Form, Input, Label, TextField } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { EmptyState } from "@/components/empty-state";
import {
  VIEW_LAYOUT_OPTIONS,
  VIEW_PRIORITY_OPTIONS,
} from "@/components/form-options";
import { SettingsHeader } from "@/components/settings-page";
import { SubmitButton } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";

export type ViewOpt = { id: string; label: string };

export type SavedViewItem = {
  id: string;
  name: string;
  layout: string;
  pinned: boolean;
  shared: boolean;
  canShare?: boolean;
  filterJson: unknown;
};

type ViewFilter = {
  version?: number;
  workflowStatusId?: string;
  status?: string;
  priority?: string;
  cycleId?: string;
  assigneeId?: string;
  projectId?: string;
};

const PRIORITY_LABEL_MAP = new Map(
  VIEW_PRIORITY_OPTIONS.filter((o) => o.id !== "").map((o) => [o.id, o.label]),
);

function ViewFormPanel({
  mode,
  view,
  teamSlug,
  workflows,
  cycles,
  members,
  projects,
  onSubmit,
  onCancel,
  onDelete,
}: {
  mode: "create" | "edit";
  view?: SavedViewItem;
  teamSlug: string;
  workflows: ViewOpt[];
  cycles: ViewOpt[];
  members: ViewOpt[];
  projects: ViewOpt[];
  onSubmit: (formData: FormData) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => Promise<void>;
}) {
  const filters = ((view?.filterJson ?? {}) as ViewFilter) || {};
  const isAdvancedV2 = filters.version === 2;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, startDelete] = useTransition();

  return (
    <Form
      action={async (formData) => {
        await onSubmit(formData);
      }}
      className="space-y-4"
    >
      {isAdvancedV2 ? (
        <input name="preserveFilter" type="hidden" value="1" />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_180px]">
        <TextField isRequired defaultValue={view?.name ?? ""} name="name">
          <Label className="!text-[12px] !font-medium !text-muted">
            View name
          </Label>
          <Input placeholder="e.g. Urgent bugs, Sprint triage…" />
        </TextField>

        <SelectField
          defaultValue={view?.layout ?? "LIST"}
          label="Default layout"
          name="layout"
          options={VIEW_LAYOUT_OPTIONS}
          size="sm"
        />
      </div>

      {isAdvancedV2 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-separator bg-surface/50 px-3.5 py-3 text-[12px]">
          <p className="text-muted">
            This view uses an advanced filter expression created from Issues.
            Its filter rules are preserved automatically when you save.
          </p>
          {view ? (
            <NextLink
              className="inline-flex items-center gap-1 font-medium text-accent hover:underline"
              href={`/t/${teamSlug}/issues?view=${view.id}`}
            >
              Edit in Issues
              <ArrowTopRightOnSquareIcon className="size-3.5" />
            </NextLink>
          ) : null}
        </div>
      ) : (
        <div className="space-y-3 rounded-lg border border-separator bg-surface/50 p-3.5">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Filter criteria
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <SelectField
              clearable
              defaultValue={filters.workflowStatusId}
              label="Status"
              name="workflowStatusId"
              options={workflows}
              placeholder="Any status"
              size="sm"
            />
            <SelectField
              clearable
              defaultValue={filters.priority}
              label="Priority"
              name="priority"
              options={VIEW_PRIORITY_OPTIONS.filter((o) => o.id !== "")}
              placeholder="Any priority"
              size="sm"
            />
            <SelectField
              clearable
              defaultValue={filters.cycleId}
              label="Cycle"
              name="cycleId"
              options={cycles}
              placeholder="Any cycle"
              size="sm"
            />
            <SelectField
              clearable
              defaultValue={filters.assigneeId}
              label="Assignee"
              name="assigneeId"
              options={members}
              placeholder="Any assignee"
              size="sm"
            />
            <SelectField
              clearable
              defaultValue={filters.projectId}
              label="Project"
              name="projectId"
              options={projects}
              placeholder="Any project"
              size="sm"
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-separator pt-3">
        {(mode === "create" || view?.canShare) && (
          <>
            <input type="hidden" name="manageSharing" value="1" />
            <Checkbox
              name="shared"
              value="on"
              defaultSelected={mode === "create" || Boolean(view?.shared)}
            >
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label className="text-[13px] font-normal text-foreground">
                  Share with team
                </Label>
              </Checkbox.Content>
            </Checkbox>
          </>
        )}
        <Checkbox
          defaultSelected={mode === "create" ? true : Boolean(view?.pinned)}
          name="pinned"
          value="on"
        >
          <Checkbox.Content>
            <Checkbox.Control>
              <Checkbox.Indicator />
            </Checkbox.Control>
            <Label className="text-[13px] font-normal text-foreground">
              Pin to sidebar
            </Label>
          </Checkbox.Content>
        </Checkbox>

        <div className="flex flex-wrap items-center gap-2">
          {mode === "edit" && onDelete ? (
            confirmDelete ? (
              <div className="flex flex-wrap items-center gap-1.5 rounded-md border border-danger/40 bg-danger-soft px-2 py-1">
                <span className="text-[12px] font-medium text-danger-soft-foreground">
                  Delete view?
                </span>
                <Button
                  isDisabled={isDeleting}
                  size="sm"
                  variant="danger"
                  onPress={() => {
                    startDelete(async () => {
                      await onDelete();
                    });
                  }}
                >
                  {isDeleting ? "Deleting…" : "Confirm"}
                </Button>
                <Button
                  isDisabled={isDeleting}
                  size="sm"
                  variant="ghost"
                  onPress={() => setConfirmDelete(false)}
                >
                  Keep
                </Button>
              </div>
            ) : (
              <Button
                className="text-danger-soft-foreground hover:bg-danger-soft"
                size="sm"
                variant="ghost"
                onPress={() => setConfirmDelete(true)}
              >
                <TrashIcon className="mr-1 size-3.5" />
                Delete
              </Button>
            )
          ) : null}

          <Button size="sm" variant="ghost" onPress={onCancel}>
            Cancel
          </Button>
          <SubmitButton
            pendingLabel={mode === "create" ? "Creating…" : "Saving…"}
            size="sm"
            variant="primary"
          >
            {mode === "create" ? "Create view" : "Save changes"}
          </SubmitButton>
        </div>
      </div>
    </Form>
  );
}

function resolveFilterChips(
  filterJson: unknown,
  lookups: {
    workflows: Map<string, string>;
    cycles: Map<string, string>;
    members: Map<string, string>;
    projects: Map<string, string>;
  },
): {
  advanced: boolean;
  chips: { key: string; label: string; value: string }[];
} {
  if (!filterJson || typeof filterJson !== "object") {
    return { advanced: false, chips: [] };
  }

  const f = filterJson as ViewFilter;

  if (f.version === 2) {
    return { advanced: true, chips: [] };
  }

  const chips: { key: string; label: string; value: string }[] = [];

  if (f.workflowStatusId) {
    chips.push({
      key: "status",
      label: "Status",
      value: lookups.workflows.get(f.workflowStatusId) ?? f.workflowStatusId,
    });
  } else if (f.status) {
    chips.push({
      key: "status",
      label: "Status",
      value: f.status,
    });
  }

  if (f.priority) {
    chips.push({
      key: "priority",
      label: "Priority",
      value: PRIORITY_LABEL_MAP.get(f.priority) ?? f.priority,
    });
  }

  if (f.cycleId) {
    chips.push({
      key: "cycle",
      label: "Cycle",
      value: lookups.cycles.get(f.cycleId) ?? f.cycleId,
    });
  }

  if (f.assigneeId) {
    chips.push({
      key: "assignee",
      label: "Assignee",
      value: lookups.members.get(f.assigneeId) ?? f.assigneeId,
    });
  }

  if (f.projectId) {
    chips.push({
      key: "project",
      label: "Project",
      value: lookups.projects.get(f.projectId) ?? f.projectId,
    });
  }

  return { advanced: false, chips };
}

export function ViewsManager({
  teamSlug,
  views,
  workflows,
  cycles,
  members,
  projects,
  onCreate,
  onUpdate,
  onTogglePin,
  onDelete,
}: {
  teamSlug: string;
  views: SavedViewItem[];
  workflows: ViewOpt[];
  cycles: ViewOpt[];
  members: ViewOpt[];
  projects: ViewOpt[];
  onCreate: (formData: FormData) => Promise<void>;
  onUpdate: (viewId: string, formData: FormData) => Promise<void>;
  onTogglePin: (viewId: string, nextPinned: boolean) => Promise<void>;
  onDelete: (viewId: string) => Promise<void>;
}) {
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pinningId, setPinningId] = useState<string | null>(null);
  const [, startPinTransition] = useTransition();

  const lookups = {
    workflows: new Map(workflows.map((o) => [o.id, o.label])),
    cycles: new Map(cycles.map((o) => [o.id, o.label])),
    members: new Map(members.map((o) => [o.id, o.label])),
    projects: new Map(projects.map((o) => [o.id, o.label])),
  };

  return (
    <>
      <SettingsHeader
        actions={
          <Button
            size="sm"
            variant={creating ? "secondary" : "primary"}
            onPress={() => {
              setEditingId(null);
              setCreating((prev) => !prev);
            }}
          >
            {creating ? (
              <XMarkIcon className="mr-1 size-3.5" />
            ) : (
              <PlusIcon className="mr-1 size-3.5" />
            )}
            {creating ? "Close" : "New view"}
          </Button>
        }
        badge={
          views.length > 0 ? (
            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
              {views.length}
            </span>
          ) : null
        }
        description="Saved issue filters and layouts pinned in your team sidebar."
        title="Views"
      />

      {creating ? (
        <section className="mb-6 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
          <div className="mb-4">
            <h2 className="text-[14px] font-semibold text-foreground">
              Create saved view
            </h2>
            <p className="mt-0.5 text-[12px] text-muted">
              Choose a layout and optional filters to reuse from your sidebar.
            </p>
          </div>
          <ViewFormPanel
            cycles={cycles}
            members={members}
            mode="create"
            projects={projects}
            teamSlug={teamSlug}
            workflows={workflows}
            onCancel={() => setCreating(false)}
            onSubmit={async (formData) => {
              await onCreate(formData);
              setCreating(false);
              router.refresh();
            }}
          />
        </section>
      ) : null}

      {views.length === 0 ? (
        !creating ? (
          <EmptyState
            action={
              <Button
                size="sm"
                variant="primary"
                onPress={() => setCreating(true)}
              >
                <PlusIcon className="mr-1 size-3.5" />
                New view
              </Button>
            }
            description="Save a filter preset from Issues, or create one here to pin it in your sidebar."
            title="No saved views yet"
          />
        ) : null
      ) : (
        <ul className="divide-y divide-separator rounded-xl border border-separator bg-overlay shadow-sm">
          {views.map((view) => {
            const isEditing = editingId === view.id;
            const isBoard = view.layout === "BOARD";
            const LayoutIcon = isBoard ? ViewColumnsIcon : QueueListIcon;
            const { advanced, chips } = resolveFilterChips(
              view.filterJson,
              lookups,
            );

            return (
              <li key={view.id} className="transition-colors">
                <div
                  className={clsx(
                    "flex flex-wrap items-center justify-between gap-3 px-4 py-3.5",
                    isEditing && "border-b border-separator bg-surface/60",
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md border border-separator bg-surface text-muted">
                      <LayoutIcon className="size-4" />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="truncate text-[14px] font-medium text-foreground"
                          title={view.name}
                        >
                          {view.name}
                        </span>
                        <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                          {isBoard ? "Board" : "List"}
                        </span>
                        {view.pinned ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-soft-foreground">
                            <BookmarkSolidIcon className="size-3" />
                            Pinned
                          </span>
                        ) : null}
                        {!view.shared ? (
                          <span className="rounded-full border border-separator px-2 py-0.5 text-[11px] text-muted">
                            Private
                          </span>
                        ) : null}
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        {advanced ? (
                          <span className="rounded-md border border-accent/25 bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-soft-foreground">
                            Advanced filter
                          </span>
                        ) : chips.length > 0 ? (
                          chips.map((chip) => (
                            <span
                              key={chip.key}
                              className="rounded-md border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted"
                            >
                              <span className="text-foreground/75">
                                {chip.label}:
                              </span>{" "}
                              {chip.value}
                            </span>
                          ))
                        ) : (
                          <span className="text-[12px] text-muted">
                            All issues · No filters applied
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      isIconOnly
                      aria-label={
                        view.pinned ? "Unpin from sidebar" : "Pin to sidebar"
                      }
                      isDisabled={pinningId === view.id}
                      size="sm"
                      variant="ghost"
                      onPress={() => {
                        setPinningId(view.id);
                        startPinTransition(async () => {
                          try {
                            await onTogglePin(view.id, !view.pinned);
                            router.refresh();
                          } finally {
                            setPinningId(null);
                          }
                        });
                      }}
                    >
                      {view.pinned ? (
                        <BookmarkSolidIcon className="size-4 text-accent" />
                      ) : (
                        <BookmarkIcon className="size-4 text-muted" />
                      )}
                    </Button>

                    <NextLink
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                      href={`/t/${teamSlug}/issues?view=${view.id}`}
                    >
                      Open
                      <ArrowTopRightOnSquareIcon className="size-3.5 text-muted" />
                    </NextLink>

                    <Button
                      size="sm"
                      variant={isEditing ? "primary" : "secondary"}
                      onPress={() => {
                        setCreating(false);
                        setEditingId(isEditing ? null : view.id);
                      }}
                    >
                      <PencilSquareIcon className="mr-1 size-3.5" />
                      {isEditing ? "Editing" : "Edit"}
                    </Button>
                  </div>
                </div>

                {isEditing ? (
                  <div className="bg-surface/40 p-5">
                    <ViewFormPanel
                      cycles={cycles}
                      members={members}
                      mode="edit"
                      projects={projects}
                      teamSlug={teamSlug}
                      view={view}
                      workflows={workflows}
                      onCancel={() => setEditingId(null)}
                      onDelete={async () => {
                        await onDelete(view.id);
                        setEditingId(null);
                        router.refresh();
                      }}
                      onSubmit={async (formData) => {
                        await onUpdate(view.id, formData);
                        setEditingId(null);
                        router.refresh();
                      }}
                    />
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
