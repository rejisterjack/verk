"use client";

import type { DateValue } from "@internationalized/date";

import { Calendar, DateField, DatePicker, Label } from "@heroui/react";

/**
 * A date field with a calendar popover: the segments to type into, and a button that opens the
 * month grid. Submits as `YYYY-MM-DD` under `name`, so a form action reads it like the plain
 * date field it replaces.
 */
export function DatePickerField({
  label,
  name,
  defaultValue,
  isReadOnly,
}: {
  label: string;
  name: string;
  defaultValue?: DateValue | null;
  isReadOnly?: boolean;
}) {
  return (
    <DatePicker
      aria-label={label}
      className="w-full"
      defaultValue={defaultValue ?? null}
      isReadOnly={isReadOnly}
      name={name}
    >
      <Label>{label}</Label>
      <DateField.Group>
        <DateField.Input>
          {(segment) => <DateField.Segment segment={segment} />}
        </DateField.Input>
        <DateField.Suffix>
          <DatePicker.Trigger>
            <DatePicker.TriggerIndicator />
          </DatePicker.Trigger>
        </DateField.Suffix>
      </DateField.Group>
      <DatePicker.Popover>
        <Calendar aria-label={`Choose ${label.toLowerCase()}`}>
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
  );
}
