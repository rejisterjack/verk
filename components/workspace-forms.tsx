"use client";

import { Form, Input, Label, TextField } from "@heroui/react";

import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";

const compactInput = "!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none";

export function RenameWorkspaceForm({
  action,
  name,
}: {
  action: (formData: FormData) => Promise<void>;
  name: string;
}) {
  return (
    <Form
      data-compact-form
      action={action}
      className="flex flex-wrap items-end gap-2.5"
    >
      <TextField
        isRequired
        className="min-w-52 flex-1"
        defaultValue={name}
        name="name"
      >
        <Label className="text-[12px] font-medium text-muted">
          Workspace name
        </Label>
        <Input className={compactInput} />
      </TextField>
      <Button
        className="h-7 px-3 text-[12px]"
        size="sm"
        type="submit"
        variant="secondary"
      >
        Save name
      </Button>
    </Form>
  );
}

export function AddWorkspaceTeamForm({
  action,
}: {
  action: (formData: FormData) => Promise<void>;
}) {
  return (
    <Form
      data-compact-form
      action={action}
      className="flex flex-wrap items-end gap-2.5"
    >
      <TextField isRequired className="min-w-52 flex-1" name="name">
        <Label className="text-[12px] font-medium text-muted">
          Create a team
        </Label>
        <Input
          className={compactInput}
          placeholder="New team name (e.g. Design, Platform)"
        />
      </TextField>
      <Button className="h-7 px-3 text-[12px]" size="sm" type="submit">
        Add team
      </Button>
    </Form>
  );
}

export function WorkspaceInitiativeForm({
  action,
  teams,
}: {
  action: (formData: FormData) => Promise<void>;
  teams: Array<{ id: string; label: string }>;
}) {
  return (
    <Form
      data-compact-form
      action={action}
      className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_10rem_10rem_auto] sm:items-end"
    >
      <TextField fullWidth isRequired name="name">
        <Label className="text-[12px] font-medium text-muted">
          Cross-team initiative
        </Label>
        <Input className={compactInput} placeholder="Company objective" />
      </TextField>
      <SelectField
        isRequired
        label="Owning team"
        name="teamId"
        options={teams}
        placeholder="Choose team"
        size="sm"
      />
      <TextField name="targetDate">
        <Label className="text-[12px] font-medium text-muted">Target</Label>
        <Input className={compactInput} type="date" />
      </TextField>
      <Button className="h-7 px-3 text-[12px]" size="sm" type="submit">
        Add initiative
      </Button>
    </Form>
  );
}
