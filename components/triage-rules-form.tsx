"use client";

import { Input, Label, TextField } from "@heroui/react";

import { ActionForm } from "@/components/ui/action-form";
import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";

type Option = { id: string; label: string };

export function TriageRulesForm({
  action,
  members,
  labels,
}: {
  action: (formData: FormData) => void | Promise<void>;
  members: Option[];
  labels: Option[];
}) {
  return (
    <ActionForm
      action={action}
      className="grid gap-2.5 sm:grid-cols-2"
      successMessage="Triage rules saved"
    >
      <TextField className="sm:col-span-2" name="titleContains">
        <Label className="text-[11.5px] text-muted">Title contains</Label>
        <Input placeholder="bug, outage, billing…" />
      </TextField>
      <SelectField
        clearable
        label="Priority is"
        name="priority"
        options={[
          { id: "URGENT", label: "Urgent" },
          { id: "HIGH", label: "High" },
          { id: "MEDIUM", label: "Medium" },
          { id: "LOW", label: "Low" },
        ]}
        placeholder="Any priority"
        size="sm"
      />
      <SelectField
        clearable
        label="Has label"
        name="labelId"
        options={labels}
        placeholder="Any label"
        size="sm"
      />
      <SelectField
        clearable
        label="Then assign"
        name="setAssigneeId"
        options={members}
        placeholder="Leave assignee"
        size="sm"
      />
      <SelectField
        clearable
        label="Then set status"
        name="setStatus"
        options={[
          { id: "BACKLOG", label: "Backlog" },
          { id: "TODO", label: "Todo" },
          { id: "IN_PROGRESS", label: "In progress" },
          { id: "DONE", label: "Done" },
          { id: "CANCELLED", label: "Canceled" },
        ]}
        placeholder="Leave status"
        size="sm"
      />
      <SelectField
        clearable
        className="sm:col-span-2"
        label="Then add label"
        name="addLabelId"
        options={labels}
        placeholder="No extra label"
        size="sm"
      />
      <div className="pt-0.5 sm:col-span-2">
        <Button size="sm" type="submit" variant="primary">
          Add rule
        </Button>
      </div>
    </ActionForm>
  );
}
