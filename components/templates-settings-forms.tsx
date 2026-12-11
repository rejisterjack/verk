"use client";

import { Input, Label, TextArea, TextField } from "@heroui/react";

import { ActionForm } from "@/components/ui/action-form";
import { TEMPLATE_PRIORITY_OPTIONS } from "@/components/form-options";
import { estimateOptions, normalizeScale } from "@/lib/estimate-points";
import { SelectField } from "@/components/ui/select-field";
import { SubmitButton as Button } from "@/components/submit-button";

type Template = {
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
}: {
  action: (formData: FormData) => void | Promise<void>;
  estimateScale?: string;
}) {
  return (
    <ActionForm
      action={action}
      className="space-y-2"
      successMessage="Template added"
    >
      <TextField isRequired name="name">
        <Label>Template name</Label>
        <Input placeholder="Template name" />
      </TextField>
      <TextField isRequired name="title">
        <Label>Issue title</Label>
        <Input placeholder="Issue title" />
      </TextField>
      <TextField name="description">
        <Label>Description</Label>
        <TextArea placeholder="Description" />
      </TextField>
      <SelectField
        defaultValue="NONE"
        label="Priority"
        name="priority"
        options={TEMPLATE_PRIORITY_OPTIONS}
      />
      <SelectField
        defaultValue="NONE"
        label="Estimate"
        name="estimate"
        options={estimateOptions(normalizeScale(estimateScale))}
      />
      <Button type="submit">Save template</Button>
    </ActionForm>
  );
}

export function UpdateTemplateForm({
  action,
  template,
  estimateScale,
}: {
  action: (formData: FormData) => void | Promise<void>;
  template: Template;
  estimateScale?: string;
}) {
  return (
    <ActionForm
      action={action}
      className="space-y-2"
      successMessage="Template saved"
    >
      <TextField isRequired defaultValue={template.name} name="name">
        <Label>Template name</Label>
        <Input />
      </TextField>
      <TextField isRequired defaultValue={template.title} name="title">
        <Label>Issue title</Label>
        <Input />
      </TextField>
      <TextField defaultValue={template.description} name="description">
        <Label>Description</Label>
        <TextArea />
      </TextField>
      <SelectField
        defaultValue={template.priority}
        label="Priority"
        name="priority"
        options={TEMPLATE_PRIORITY_OPTIONS}
      />
      <SelectField
        defaultValue={template.estimate}
        label="Estimate"
        name="estimate"
        options={estimateOptions(
          normalizeScale(estimateScale),
          template.estimate,
        )}
      />
      <Button size="sm" type="submit">
        Update
      </Button>
    </ActionForm>
  );
}
