"use client";

import { Form, Input, Label, TextField } from "@heroui/react";

import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";

type IssueOpt = { number: number; title: string };

const compactInput = "!h-7 !min-h-7 !px-2.5 !py-0 text-[12px] leading-none";

export function CreateCustomerForm({
  action,
}: {
  action: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <Form
      data-compact-form
      action={action}
      className="grid items-end gap-2.5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]"
    >
      <TextField isRequired name="name">
        <Label className="text-[12px] font-medium text-muted">Name</Label>
        <Input className={compactInput} placeholder="Acme Corp" />
      </TextField>
      <TextField name="domain">
        <Label className="text-[12px] font-medium text-muted">Domain</Label>
        <Input className={compactInput} placeholder="acme.com" />
      </TextField>
      <TextField name="tier">
        <Label className="text-[12px] font-medium text-muted">Tier</Label>
        <Input className={compactInput} placeholder="Enterprise" />
      </TextField>
      <TextField name="arr">
        <Label className="text-[12px] font-medium text-muted">
          Annual revenue
        </Label>
        <Input
          className={compactInput}
          inputMode="numeric"
          placeholder="50000"
        />
      </TextField>
      <Button className="h-7 px-3 text-[12px]" size="sm" type="submit">
        Add customer
      </Button>
    </Form>
  );
}

export function CustomerValueForm({
  action,
  tier,
  arr,
}: {
  action: (formData: FormData) => void | Promise<void>;
  tier: string;
  arr: number;
}) {
  return (
    <Form
      data-compact-form
      action={action}
      className="grid items-end gap-2.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
    >
      <TextField defaultValue={tier} name="tier">
        <Label className="text-[12px] font-medium text-muted">Tier</Label>
        <Input className={compactInput} placeholder="Enterprise" />
      </TextField>
      <TextField defaultValue={arr ? String(arr) : ""} name="arr">
        <Label className="text-[12px] font-medium text-muted">
          Annual revenue
        </Label>
        <Input
          className={compactInput}
          inputMode="numeric"
          placeholder="Annual revenue"
        />
      </TextField>
      <Button
        className="h-7 px-2.5 text-[12px]"
        size="sm"
        type="submit"
        variant="secondary"
      >
        Save value
      </Button>
    </Form>
  );
}

export function LinkCustomerRequestForm({
  action,
  issues,
}: {
  action: (formData: FormData) => void | Promise<void>;
  issues: IssueOpt[];
}) {
  return (
    <Form
      data-compact-form
      action={action}
      className="flex flex-wrap items-center gap-2"
    >
      <TextField isRequired className="min-w-40 flex-1" name="body">
        <Label className="sr-only">Request</Label>
        <Input className={compactInput} placeholder="Log a request or quote…" />
      </TextField>
      <SelectField
        clearable
        hideLabel
        className="w-full sm:w-52"
        fullWidth={false}
        label="Issue"
        name="issueNumber"
        options={issues.map((issue) => ({
          id: String(issue.number),
          label: `#${issue.number} ${issue.title}`,
        }))}
        placeholder="Link issue (optional)"
        size="sm"
      />
      <Button
        className="h-7 px-2.5 text-[12px]"
        size="sm"
        type="submit"
        variant="secondary"
      >
        Link
      </Button>
    </Form>
  );
}
