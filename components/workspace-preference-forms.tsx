"use client";

import { Form } from "@heroui/react";

import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";
import { PREFERENCE_OPTIONS, type Preferences } from "@/lib/preferences";

/** The choice that leaves a key to the product default; the service drops it, so nothing is stored. */
const PRODUCT_DEFAULT = "default";

/**
 * Workspace admins: the defaults every member starts from (row 1.09). A field left at
 * "Product default" is not stored, so the workspace's row only names what it decided.
 */
export function WorkspaceDefaultsForm({
  action,
  defaults,
}: {
  action: (formData: FormData) => Promise<void>;
  defaults: Partial<Preferences>;
}) {
  return (
    <Form
      data-compact-form
      action={action}
      className="grid gap-3 sm:grid-cols-2"
    >
      {PREFERENCE_OPTIONS.map((entry) => (
        <SelectField
          defaultValue={
            defaults[entry.key] === undefined
              ? PRODUCT_DEFAULT
              : String(defaults[entry.key])
          }
          key={entry.key}
          label={`${entry.label} — ${entry.hint}`}
          name={entry.key}
          options={[
            { id: PRODUCT_DEFAULT, label: "Product default" },
            ...entry.options,
          ]}
          size="sm"
        />
      ))}
      <div className="flex items-end sm:col-span-2">
        <Button className="h-7 px-3 text-[12px]" size="sm" variant="secondary">
          Save workspace defaults
        </Button>
      </div>
    </Form>
  );
}
