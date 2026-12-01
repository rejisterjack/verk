"use client";

import { Input, Label, TextArea, TextField } from "@heroui/react";
import { useMemo, useState } from "react";

import { SubmitButton as Button } from "@/components/submit-button";
import { SelectField } from "@/components/ui/select-field";

type Template = {
  id: string;
  name: string;
  priority: string;
  estimate: string;
  labelId: string | null;
  labelName?: string | null;
};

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
    <form action={action} className="max-w-lg space-y-3 px-4 py-4">
      <SelectField
        fullWidth={false}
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
      {selected?.labelName ? (
        <p className="text-[12px] text-muted">Label: {selected.labelName}</p>
      ) : null}
      <SelectField
        fullWidth={false}
        label="Priority"
        name="priority"
        options={["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"].map((item) => ({
          id: item,
          label: item,
        }))}
        size="sm"
        value={priority}
        onChange={(key) => setPriority(String(key ?? "NONE"))}
      />
      <SelectField
        fullWidth={false}
        label="Estimate"
        name="estimate"
        options={["NONE", "XS", "S", "M", "L", "XL", "XXL"].map((item) => ({
          id: item,
          label: item,
        }))}
        size="sm"
        value={estimate}
        onChange={(key) => setEstimate(String(key ?? "NONE"))}
      />
      <TextField className="max-w-lg" name="detail">
        <Label className="text-[12px] text-muted">Detail</Label>
        <TextArea
          className="!text-[13px]"
          placeholder="What should the issue say?"
          rows={4}
        />
      </TextField>
      <TextField className="max-w-lg" name="customer">
        <Label className="text-[12px] text-muted">Customer</Label>
        <Input
          className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
          placeholder="Optional"
        />
      </TextField>
      <Button size="sm" type="submit">
        Create issue
      </Button>
    </form>
  );
}
