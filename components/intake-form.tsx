"use client";

import { Input, Label, TextArea, TextField } from "@heroui/react";
import { useMemo, useState } from "react";

import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";
import { ESTIMATE_LABELS, PRIORITY_LABELS } from "@/lib/labels";

type Template = {
  id: string;
  name: string;
  priority: string;
  estimate: string;
  labelId: string | null;
  labelName?: string | null;
};

const PRIORITIES = ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"] as const;
const ESTIMATES = ["NONE", "XS", "S", "M", "L", "XL", "XXL"] as const;

export function IntakeForm({
  action,
  templates,
}: {
  action: (formData: FormData) => void | Promise<void>;
  templates: Template[];
}) {
  const [templateId, setTemplateId] = useState(templates[0]?.id ?? "");
  const selected = useMemo(
    () => templates.find((template) => template.id === templateId),
    [templateId, templates],
  );
  const [priority, setPriority] = useState(selected?.priority ?? "NONE");
  const [estimate, setEstimate] = useState(selected?.estimate ?? "NONE");

  function choose(id: string) {
    const next = templates.find((template) => template.id === id);

    setTemplateId(id);
    setPriority(next?.priority ?? "NONE");
    setEstimate(next?.estimate ?? "NONE");
  }

  return (
    <form
      action={action}
      className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectField
          label="Template"
          name="templateId"
          options={[
            { id: "", label: "None" },
            ...templates.map((template) => ({
              id: template.id,
              label: template.name,
            })),
          ]}
          size="sm"
          value={templateId}
          onChange={(key) => choose(String(key ?? ""))}
        />
        <SelectField
          label="Priority"
          name="priority"
          options={PRIORITIES.map((item) => ({
            id: item,
            label: PRIORITY_LABELS[item],
          }))}
          size="sm"
          value={priority}
          onChange={(key) => setPriority(String(key ?? "NONE"))}
        />
        <SelectField
          label="Estimate"
          name="estimate"
          options={ESTIMATES.map((item) => ({
            id: item,
            label: ESTIMATE_LABELS[item],
          }))}
          size="sm"
          value={estimate}
          onChange={(key) => setEstimate(String(key ?? "NONE"))}
        />
      </div>

      {selected?.labelName ? (
        <div className="flex items-center gap-2 text-[12px] text-muted">
          <span>Auto-applied label:</span>
          <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium text-foreground">
            {selected.labelName}
          </span>
        </div>
      ) : null}

      <TextField name="detail">
        <Label className="text-[12px] font-medium text-muted">Detail</Label>
        <TextArea
          className="!text-[13px]"
          placeholder="Describe the request, context, or reproduction steps…"
          rows={5}
        />
      </TextField>

      <TextField name="customer">
        <Label className="text-[12px] font-medium text-muted">Customer</Label>
        <Input
          className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
          placeholder="Optional customer name (links as a customer request)"
        />
      </TextField>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-separator pt-3">
        <span className="text-[12px] text-muted">
          Files a new issue in Backlog and opens it immediately.
        </span>
        <Button
          className="text-[12px]"
          size="sm"
          type="submit"
          variant="primary"
        >
          Create issue
        </Button>
      </div>
    </form>
  );
}
