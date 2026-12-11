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
      action={action}
      className="mb-6 flex items-end gap-2"
      successMessage="Webhook added"
    >
      <TextField isRequired className="flex-1" name="url" type="url">
        <Label>Webhook URL</Label>
        <Input placeholder="https://example.com/hooks/verk" />
      </TextField>
      <Button type="submit">Add</Button>
    </ActionForm>
  );
}
