"use client";
import { ProjectInitiativePicker } from "@/components/project-initiative-picker";

import { Input, Label, TextField } from "@heroui/react";

import { ActionForm } from "@/components/ui/action-form";
import { SubmitButton as Button } from "@/components/submit-button";
import { DateFieldControl } from "@/components/ui/form-controls";
import { SelectField } from "@/components/ui/select-field";

export type ProjectFormOption = {
  id: string;
  label: string;
};

const STATUS_OPTIONS: ProjectFormOption[] = [
  { id: "BACKLOG", label: "Backlog" },
  { id: "PLANNED", label: "Planned" },
  { id: "IN_PROGRESS", label: "In progress" },
  { id: "COMPLETED", label: "Completed" },
  { id: "CANCELLED", label: "Canceled" },
];

export function CreateProjectForm({
  action,
  members = [],
  initiatives = [],
  projectStates = [],
  onCancel,
}: {
  action: (formData: FormData) => void | Promise<void>;
  members?: ProjectFormOption[];
  initiatives?: ProjectFormOption[];
  projectStates?: ProjectFormOption[];
  onCancel?: () => void;
}) {
  return (
    <ActionForm
      action={action}
      className="space-y-3 rounded-xl border border-separator bg-overlay p-4 shadow-sm"
      successMessage="Project created"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-[13px] font-semibold text-foreground">
            New project
          </h2>
          <p className="text-[12px] text-muted">
            Group issues around a deliverable, milestone schedule, and owner.
          </p>
        </div>
        {onCancel ? (
          <Button
            className="h-7 px-2 text-[12px] text-muted hover:text-foreground"
            size="sm"
            type="button"
            variant="ghost"
            onPress={onCancel}
          >
            Cancel
          </Button>
        ) : null}
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <TextField fullWidth isRequired className="lg:col-span-2" name="name">
          <Label className="text-[12px] font-medium text-muted">
            Project name
          </Label>
          <Input placeholder="Launch Verk v2" />
        </TextField>

        <TextField fullWidth className="lg:col-span-2" name="summary">
          <Label className="text-[12px] font-medium text-muted">Summary</Label>
          <Input placeholder="Short objective or scope for the team" />
        </TextField>

        {projectStates.length > 0 ? (
          <SelectField
            defaultValue={projectStates[0]?.id}
            label="Status"
            name="statusId"
            options={projectStates}
            size="sm"
          />
        ) : (
          <SelectField
            defaultValue="PLANNED"
            label="Status"
            name="status"
            options={STATUS_OPTIONS}
            size="sm"
          />
        )}

        {members.length > 0 ? (
          <SelectField
            clearable
            label="Lead"
            name="leadId"
            options={members}
            placeholder="Unassigned"
            size="sm"
          />
        ) : null}

        <ProjectInitiativePicker options={initiatives} />

        <DateFieldControl
          className="w-full"
          label="Start date"
          name="startDate"
        />
        <DateFieldControl
          className="w-full"
          label="Target date"
          name="targetDate"
        />
      </div>

      <div className="flex items-center justify-end gap-2 pt-1">
        <Button size="sm" type="submit" variant="primary">
          Create project
        </Button>
      </div>
    </ActionForm>
  );
}
