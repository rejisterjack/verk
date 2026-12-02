"use client";

import type { ComponentProps, ReactNode } from "react";

import { Checkbox, Label } from "@heroui/react";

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
