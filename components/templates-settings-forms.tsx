"use client";

import { Input, Label, TextArea, TextField } from "@heroui/react";

import { ActionForm } from "@/components/ui/action-form";
import { TEMPLATE_PRIORITY_OPTIONS } from "@/components/form-options";
import { estimateOptions, normalizeScale } from "@/lib/estimate-points";
import { SelectField } from "@/components/ui/select-field";
import { SubmitButton as Button } from "@/components/submit-button";

type Choice = { id: string; name: string };
function TemplateLabels({
  labels,
  selected = [],
}: {
  labels: Choice[];
  selected?: string[];
}) {
  if (!labels.length) return null;
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-medium text-muted">Labels</legend>
      <div className="flex max-h-40 flex-wrap gap-2 overflow-auto">
        {labels.map((label) => (
          <label
            key={label.id}
            className="inline-flex cursor-pointer items-center gap-2 rounded-md border border-separator px-2 py-1 text-xs text-foreground"
          >
            <input
              type="checkbox"
              className="accent-accent"
              name="labelIds"
              value={label.id}
              defaultChecked={selected.includes(label.id)}
            />
            {label.name}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

type Template = {
  labelIds?: string[];
  id: string;
  name: string;
  title: string;
  description: string;
  priority: string;
  estimate: string;
};

export function CreateTemplateForm({
  action,
  estimateScale,
  labels = [],
}: {
  labels?: Choice[];
  action: (formData: FormData) => void | Promise<void>;
  estimateScale?: string;
}) {
  return (
    <ActionForm
      data-compact-form
      action={action}
      className="space-y-2.5"
      successMessage="Template added"
    >
      <TextField isRequired name="name">
        <Label className="!text-[12px] !font-medium !text-muted">
          Template name
        </Label>
        <Input
          className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none"
          placeholder="Template name"
        />
      </TextField>
      <TextField isRequired name="title">
        <Label className="!text-[12px] !font-medium !text-muted">
          Issue title
        </Label>
        <Input
          className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none"
          placeholder="Issue title"
        />
      </TextField>
      <TextField name="description">
        <Label className="!text-[12px] !font-medium !text-muted">
          Description
        </Label>
        <TextArea className="!text-[12px]" placeholder="Description" />
      </TextField>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          defaultValue="NONE"
          label="Priority"
          name="priority"
          options={TEMPLATE_PRIORITY_OPTIONS}
          size="sm"
        />
        <SelectField
          defaultValue="NONE"
          label="Estimate"
          name="estimate"
          options={estimateOptions(normalizeScale(estimateScale))}
          size="sm"
        />
      </div>
      <TemplateLabels labels={labels} />
      <Button className="h-7 text-[12px]" size="sm" type="submit">
        Save template
      </Button>
    </ActionForm>
  );
}

export function UpdateTemplateForm({
  action,
  template,
  estimateScale,
  labels = [],
}: {
  labels?: Choice[];
  action: (formData: FormData) => void | Promise<void>;
  template: Template;
  estimateScale?: string;
}) {
  return (
    <ActionForm
      data-compact-form
      action={action}
      className="space-y-2.5"
      successMessage="Template saved"
    >
      <TemplateLabels labels={labels} selected={template.labelIds} />
      <TextField isRequired defaultValue={template.name} name="name">
        <Label className="!text-[12px] !font-medium !text-muted">
          Template name
        </Label>
        <Input className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none" />
      </TextField>
      <TextField isRequired defaultValue={template.title} name="title">
        <Label className="!text-[12px] !font-medium !text-muted">
          Issue title
        </Label>
        <Input className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none" />
      </TextField>
      <TextField defaultValue={template.description} name="description">
        <Label className="!text-[12px] !font-medium !text-muted">
          Description
        </Label>
        <TextArea className="!text-[12px]" />
      </TextField>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField
          defaultValue={template.priority}
          label="Priority"
          name="priority"
          options={TEMPLATE_PRIORITY_OPTIONS}
          size="sm"
        />
        <SelectField
          defaultValue={template.estimate}
          label="Estimate"
          name="estimate"
          options={estimateOptions(
            normalizeScale(estimateScale),
            template.estimate,
          )}
          size="sm"
        />
      </div>
      <Button className="h-7 text-[12px]" size="sm" type="submit">
        Update
      </Button>
    </ActionForm>
  );
}
