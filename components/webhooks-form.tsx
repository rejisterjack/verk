"use client";

import { Input, Label, TextField } from "@heroui/react";
import { useState } from "react";

import { WEBHOOK_RESOURCES } from "@/lib/webhook-envelope";
import { SelectField } from "@/components/ui/select-field";
import { SubmitButton as Button } from "@/components/submit-button";

export function ResourceChoices({ selected }: { selected: readonly string[] }) {
  return (
    <fieldset className="flex basis-full flex-wrap gap-3 text-xs">
      <legend className="mb-2 font-medium">Resource types</legend>
      {WEBHOOK_RESOURCES.map((type) => (
        <label key={type} className="flex items-center gap-1">
          <input
            className="accent-accent"
            defaultChecked={selected.includes(type)}
            name="resourceTypes"
            type="checkbox"
            value={type}
          />
          {type}
        </label>
      ))}
    </fieldset>
  );
}

export function CreateWebhookForm({
  action,
}: {
  action: (
    formData: FormData,
  ) => Promise<{ secret: string } | { error: string }>;
}) {
  const [result, setResult] = useState<
    { secret: string } | { error: string } | null
  >(null);

  return (
    <>
      <form
        data-compact-form
        action={async (data) => {
          setResult(null);
          try {
            setResult(await action(data));
          } catch {
            setResult({
              error: "Could not add webhook. Refresh to check its status.",
            });
          }
        }}
        className="flex flex-wrap items-end gap-2.5 rounded-xl border border-separator bg-overlay p-4 shadow-sm"
      >
        <TextField isRequired className="min-w-48 flex-1" name="url" type="url">
          <Label className="!text-[12px] !font-medium !text-muted">
            Webhook URL
          </Label>
          <Input placeholder="https://example.com/hooks/verk" />
        </TextField>
        <SelectField
          className="w-44 shrink-0"
          defaultValue="verk"
          label="Payload format"
          name="format"
          options={[
            { id: "verk", label: "Verk" },
            { id: "linear", label: "Linear-compatible" },
          ]}
          size="sm"
        />
        <ResourceChoices selected={["Issue", "Comment"]} />
        <Button size="sm" type="submit">
          Add
        </Button>
      </form>
      {result &&
        ("error" in result ? (
          <p className="mt-2 text-sm text-danger" role="alert">
            {result.error}
          </p>
        ) : (
          <section
            className="mt-3 rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm"
            role="status"
          >
            <p>Copy your signing secret now. It is shown once.</p>
            <code className="block break-all py-2">{result.secret}</code>
            <button
              className="text-accent"
              type="button"
              onClick={() => setResult(null)}
            >
              Dismiss
            </button>
          </section>
        ))}
    </>
  );
}
