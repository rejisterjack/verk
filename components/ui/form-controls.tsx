"use client";

import type { ComponentProps, ReactNode } from "react";

import { Checkbox, DateField, Label } from "@heroui/react";
import { parseDate } from "@internationalized/date";

/**
 * HeroUI form controls behind a client boundary.
 *
 * The `@heroui/react` barrel is not importable from a Server Component (it pulls in
 * `client-only`), so pages without a "use client" banner import these from here instead.
 * Only serializable props (name, defaultValue, variant…) may be passed from a server file.
 */
export {
  Button,
  Checkbox,
  Input,
  Label,
  TextArea,
  TextField,
} from "@heroui/react";

/**
 * Composed checkbox for Server Components, which cannot access dot-notation
 * subcomponents (`Checkbox.Content`, `Checkbox.Control`) across a client boundary.
 */
export function CheckboxField({
  label,
  labelClassName,
  ...props
}: ComponentProps<typeof Checkbox> & {
  label: ReactNode;
  labelClassName?: string;
}) {
  return (
    <Checkbox {...props}>
      <Checkbox.Content>
        <Checkbox.Control>
          <Checkbox.Indicator />
        </Checkbox.Control>
        <Label className={labelClassName}>{label}</Label>
      </Checkbox.Content>
    </Checkbox>
  );
}

/**
 * The one date control for forms: a labelled, segmented date field. Its form
 * value is `YYYY-MM-DD`, the same wire shape as a native date input, so server
 * actions keep reading it with `formData.get(name)`.
 */
export function DateFieldControl({
  name,
  label,
  defaultValue,
  isRequired,
  className,
  labelClassName = "text-[11.5px] text-muted",
  groupClassName,
  inputClassName,
}: {
  name: string;
  label: string;
  /** `YYYY-MM-DD`; omit or pass null for an empty field. */
  defaultValue?: string | null;
  /** For compact inline uses: a date beside a text field in one row. */
  groupClassName?: string;
  inputClassName?: string;
  isRequired?: boolean;
  className?: string;
  labelClassName?: string;
}) {
  return (
    <DateField
      className={className}
      defaultValue={defaultValue ? parseDate(defaultValue) : null}
      isRequired={isRequired}
      name={name}
    >
      <Label className={labelClassName}>{label}</Label>
      <DateField.Group className={groupClassName}>
        <DateField.Input className={inputClassName}>
          {(segment) => <DateField.Segment segment={segment} />}
        </DateField.Input>
      </DateField.Group>
    </DateField>
  );
}
