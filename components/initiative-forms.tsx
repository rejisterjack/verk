"use client";

import {
  Calendar,
  DateField,
  DatePicker,
  Form,
  Input,
  Label,
  TextField,
} from "@heroui/react";
import { parseDate } from "@internationalized/date";

import {
  INITIATIVE_HEALTH_OPTIONS,
  isoDateOnly,
} from "@/components/form-options";
import { SelectField } from "@/components/ui/select-field";
import { SubmitButton as Button } from "@/components/submit-button";

type ButtonVariant = "primary" | "secondary" | "tertiary" | "ghost" | "danger";

const compactInput = "!h-7 !min-h-7 !px-2.5 !py-0 text-[12px] leading-none";

export function CreateInitiativeForm({
  action,
  className,
  submitLabel,
  variant,
  parents = [],
}: {
  action: (formData: FormData) => void | Promise<void>;
  className?: string;
  submitLabel: string;
  variant?: ButtonVariant;
  parents?: { id: string; label: string }[];
}) {
  return (
    <Form
      data-compact-form
      action={action}
      className={
        className ??
        "grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto_auto] sm:items-end"
      }
    >
      <TextField fullWidth isRequired name="name">
        <Label className="!text-[12px] !font-medium !text-muted">
          Initiative
        </Label>
        <Input
          className={compactInput}
          placeholder="e.g. Q4 Mobile App Launch"
        />
      </TextField>
      {parents.length ? (
        <SelectField
          clearable
          label="Parent"
          name="parentId"
          options={parents}
          placeholder="Top level"
          size="sm"
        />
      ) : null}
      <DatePicker defaultValue={null} name="targetDate">
        <Label className="text-[12px] text-muted">Target date</Label>
        <DateField.Group className="!h-7 !min-h-7 !max-h-7 !overflow-hidden !px-2.5 !py-0 text-[12px]">
          <DateField.Input className="!h-7 !min-h-0 !py-0">
            {(segment) => <DateField.Segment segment={segment} />}
          </DateField.Input>
          <DateField.Suffix>
            <DatePicker.Trigger className="!size-6">
              <DatePicker.TriggerIndicator />
            </DatePicker.Trigger>
          </DateField.Suffix>
        </DateField.Group>
        <DatePicker.Popover>
          <Calendar aria-label="Choose target date">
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
      <Button
        className="h-7 px-2.5 text-[12px]"
        size="sm"
        type="submit"
        variant={variant}
      >
        {submitLabel}
      </Button>
    </Form>
  );
}

export function EditInitiativeForm({
  action,
  name,
  health,
  targetDate,
  className,
  initiativeId,
  parentId,
  parents,
}: {
  parentId?: string | null;
  parents?: { id: string; label: string }[];
  action: (formData: FormData) => void | Promise<void>;
  name: string;
  health: string;
  targetDate: Date | null;
  className?: string;
  initiativeId?: string;
}) {
  const target = isoDateOnly(targetDate);

  return (
    <Form
      data-compact-form
      action={action}
      className={
        className ?? "flex flex-1 flex-wrap items-end gap-2.5 text-[12px]"
      }
    >
      {parents && (
        <SelectField
          clearable
          className="w-44"
          defaultValue={parentId ?? undefined}
          fullWidth={false}
          label="Parent"
          name="parentId"
          options={parents}
          placeholder="No parent"
          size="sm"
        />
      )}
      {initiativeId ? (
        <input name="initiativeId" type="hidden" value={initiativeId} />
      ) : null}
      <TextField isRequired className="w-44" defaultValue={name} name="name">
        <Label className="!text-[12px] !font-medium !text-muted">Name</Label>
        <Input className={compactInput} />
      </TextField>
      <DateField
        defaultValue={target ? parseDate(target) : null}
        name="targetDate"
      >
        <Label className="!text-[12px] !font-medium !text-muted">Target</Label>
        <DateField.Group className="!h-7 !min-h-7 !max-h-7 !overflow-hidden !px-2.5 !py-0 text-[12px]">
          <DateField.Input className="!h-7 !min-h-0 !py-0">
            {(segment) => <DateField.Segment segment={segment} />}
          </DateField.Input>
        </DateField.Group>
      </DateField>
      <SelectField
        className="w-28"
        defaultValue={health}
        fullWidth={false}
        label="Health"
        name="health"
        options={INITIATIVE_HEALTH_OPTIONS}
        size="sm"
      />
      <Button
        className="h-7 px-3 text-[12px]"
        size="sm"
        type="submit"
        variant="secondary"
      >
        Save
      </Button>
    </Form>
  );
}

export function EditInitiativeInlineForm({
  action,
  name,
  health,
  targetDate,
  projectCount,
}: {
  action: (formData: FormData) => void | Promise<void>;
  name: string;
  health: string;
  targetDate: Date | null;
  projectCount: number;
}) {
  const target = isoDateOnly(targetDate);

  return (
    <Form
      data-compact-form
      action={action}
      className="flex flex-1 flex-wrap items-center gap-2 text-xs"
    >
      <TextField
        isRequired
        className="min-w-[160px] flex-1"
        defaultValue={name}
        name="name"
      >
        <Label className="sr-only">Name</Label>
        <Input className={compactInput} />
      </TextField>
      <DateField
        defaultValue={target ? parseDate(target) : null}
        name="targetDate"
      >
        <Label className="sr-only">Target date</Label>
        <DateField.Group className="!h-7 !min-h-7 !max-h-7 !overflow-hidden !px-2.5 !py-0 text-[12px]">
          <DateField.Input className="!h-7 !min-h-0 !py-0">
            {(segment) => <DateField.Segment segment={segment} />}
          </DateField.Input>
        </DateField.Group>
      </DateField>
      <SelectField
        hideLabel
        defaultValue={health}
        label="Health"
        name="health"
        options={INITIATIVE_HEALTH_OPTIONS}
        size="sm"
      />
      <span className="text-muted">
        {projectCount} {projectCount === 1 ? "project" : "projects"}
      </span>
      <Button
        className="h-7 px-2 text-[12px]"
        size="sm"
        type="submit"
        variant="ghost"
      >
        Save
      </Button>
    </Form>
  );
}
