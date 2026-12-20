"use client";
import { ProjectInitiativePicker } from "@/components/project-initiative-picker";

import { Input, Label, TextArea, TextField } from "@heroui/react";

import { ActionForm } from "@/components/ui/action-form";
import {
  INITIATIVE_HEALTH_OPTIONS,
  PROJECT_STATUS_OPTIONS,
  isoDateOnly,
} from "@/components/form-options";
import { DateFieldControl } from "@/components/ui/form-controls";
import { SelectField } from "@/components/ui/select-field";
import { SubmitButton as Button } from "@/components/submit-button";

type Member = {
  user: { id: string; name: string | null; email: string };
};

type Initiative = { id: string; name: string };

export function ProjectSettingsForm({
  action,
  project,
  members,
  initiatives,
  projectStates = [],
}: {
  action: (formData: FormData) => void | Promise<void>;
  project: {
    name: string;
    summary: string;
    status: string;
    statusId?: string | null;
    leadId: string | null;
    initiativeId: string | null;
    initiativeLinks: { initiativeId: string }[];
    revision: number;
    startDate?: Date | null;
    targetDate: Date | null;
  };
  members: Member[];
  initiatives: Initiative[];
  projectStates?: { id: string; label: string }[];
}) {
  const target = isoDateOnly(project.targetDate);
  const start = isoDateOnly(project.startDate ?? null);

  return (
    <ActionForm
      data-compact-form
      action={action}
      className="mb-6 space-y-2.5 rounded-xl border border-separator bg-overlay p-3.5 shadow-xs"
      successMessage="Project saved"
    >
      <TextField isRequired defaultValue={project.name} name="name">
        <Label className="!text-[12px] !font-medium !text-muted">Name</Label>
        <Input className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none" />
      </TextField>
      <TextField defaultValue={project.summary} name="summary">
        <Label className="!text-[12px] !font-medium !text-muted">Summary</Label>
        <TextArea className="!text-[12px]" />
      </TextField>
      {projectStates.length > 0 ? (
        <SelectField
          defaultValue={project.statusId ?? undefined}
          label="Status"
          name="statusId"
          options={projectStates}
          placeholder="Choose status"
          size="sm"
        />
      ) : (
        <SelectField
          defaultValue={project.status}
          label="Status"
          name="status"
          options={PROJECT_STATUS_OPTIONS}
          size="sm"
        />
      )}
      <SelectField
        clearable
        defaultValue={project.leadId ?? undefined}
        label="Lead"
        name="leadId"
        options={members.map((member) => ({
          id: member.user.id,
          label: member.user.name ?? member.user.email,
        }))}
        placeholder="No lead"
        size="sm"
      />
      <input type="hidden" name="revision" value={project.revision} />
      <ProjectInitiativePicker
        primary={project.initiativeId}
        linked={project.initiativeLinks.map((l) => l.initiativeId)}
        options={initiatives.map((i) => ({ id: i.id, label: i.name }))}
      />
      <DateFieldControl
        defaultValue={start}
        groupClassName="!h-7 !min-h-7 !max-h-7 !overflow-hidden !px-2.5 !py-0 text-[12px]"
        inputClassName="!h-7 !min-h-0 !py-0"
        label="Start date"
        labelClassName="!text-[12px] !font-medium !text-muted"
        name="startDate"
      />
      <DateFieldControl
        defaultValue={target}
        groupClassName="!h-7 !min-h-7 !max-h-7 !overflow-hidden !px-2.5 !py-0 text-[12px]"
        inputClassName="!h-7 !min-h-0 !py-0"
        label="Target date"
        labelClassName="!text-[12px] !font-medium !text-muted"
        name="targetDate"
      />
      <Button className="h-7 w-full text-[12px]" size="sm" type="submit">
        Save project
      </Button>
    </ActionForm>
  );
}

export function AddMilestoneForm({
  action,
}: {
  action: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <ActionForm
      data-compact-form
      action={action}
      className="mt-3 flex flex-wrap items-center gap-2"
      successMessage="Milestone added"
    >
      <TextField className="min-w-40 flex-1" name="name">
        <Label className="sr-only">Name</Label>
        <Input
          className="!h-7 !min-h-7 !px-2.5 !py-0 text-[12px] leading-none"
          placeholder="New milestone"
        />
      </TextField>
      <DateFieldControl
        groupClassName="!h-7 !min-h-7 !max-h-7 !overflow-hidden !px-2.5 !py-0 text-[12px]"
        inputClassName="!h-7 !min-h-0 !py-0"
        label="Target date"
        labelClassName="sr-only"
        name="targetDate"
      />
      <Button
        className="h-7 px-2.5 text-[12px]"
        size="sm"
        type="submit"
        variant="tertiary"
      >
        Add
      </Button>
    </ActionForm>
  );
}

export function PostProjectUpdateForm({
  action,
  update,
}: {
  update?: { id: string; body: string; health: string; updatedAt: string };
  action: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <ActionForm
      data-compact-form
      action={action}
      className="mt-2 space-y-2.5"
      successMessage={update ? "Changes saved" : "Update posted"}
    >
      {update && (
        <>
          <input type="hidden" name="id" value={update.id} />
          <input
            type="hidden"
            name="expectedUpdatedAt"
            value={update.updatedAt}
          />
        </>
      )}
      <TextField isRequired name="body" defaultValue={update?.body}>
        <Label className="!text-[12px] !font-medium !text-muted">Update</Label>
        <TextArea className="!text-[12px]" />
      </TextField>
      <SelectField
        defaultValue={update?.health ?? "ON_TRACK"}
        label="Health"
        name="health"
        options={INITIATIVE_HEALTH_OPTIONS}
        size="sm"
      />
      <Button className="h-7 text-[12px]" size="sm" type="submit">
        {update ? "Save changes" : "Post update"}
      </Button>
    </ActionForm>
  );
}

export function AddDependencyForm({
  action,
  options,
}: {
  action: (formData: FormData) => void | Promise<void>;
  options: { id: string; label: string }[];
}) {
  if (options.length === 0) {
    return (
      <p className="mt-2 text-[12px] text-muted">
        No other projects to depend on yet.
      </p>
    );
  }

  return (
    <ActionForm
      data-compact-form
      action={action}
      className="mt-3 flex flex-wrap items-center gap-2"
      successMessage="Dependency added"
    >
      <SelectField
        hideLabel
        isRequired
        className="min-w-48 flex-1"
        label="Depends on"
        name="dependsOnId"
        options={options}
        placeholder="Depends on…"
        size="sm"
      />
      <Button
        className="h-7 px-2.5 text-[12px]"
        size="sm"
        type="submit"
        variant="tertiary"
      >
        Add dependency
      </Button>
    </ActionForm>
  );
}
