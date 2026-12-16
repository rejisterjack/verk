"use client";

import { Input, Label, TextField } from "@heroui/react";

import { ActionForm } from "@/components/ui/action-form";
import { SubmitButton as Button } from "@/components/submit-button";

export function CreateWebhookForm({
  action,
}: {
  action: (formData: FormData) => Promise<void>;
}) {
  return (
    <ActionForm
      data-compact-form
      action={action}
      className="flex items-end gap-2.5 rounded-xl border border-separator bg-overlay p-4 shadow-sm"
      successMessage="Webhook added"
    >
      <TextField isRequired className="flex-1" name="url" type="url">
        <Label className="!text-[12px] !font-medium !text-muted">
          Webhook URL
        </Label>
        <Input
          className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none"
          placeholder="https://example.com/hooks/verk"
        />
      </TextField>
      <Button className="h-7 px-3 text-[12px]" size="sm" type="submit">
        Add
      </Button>
    </ActionForm>
  );
}
