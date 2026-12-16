"use client";

import { Form, Input, Label, TextField } from "@heroui/react";

import { SubmitButton as Button } from "@/components/submit-button";

export function ImportApiForm({
  action,
}: {
  action: (formData: FormData) => void | Promise<void>;
}) {
  return (
    <Form action={action} className="space-y-3">
      <TextField isRequired name="apiKey" type="password">
        <Label className="!text-[12px] !font-medium !text-muted">
          Linear API key
        </Label>
        <Input
          className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
          placeholder="lin_api_…"
        />
      </TextField>
      <TextField name="teamKey">
        <Label className="!text-[12px] !font-medium !text-muted">
          Linear team key (optional)
        </Label>
        <Input
          className="!h-8 !min-h-8 !px-2.5 !py-0 !text-[13px] leading-none"
          placeholder="Optional Linear team key filter (e.g. ENG)"
        />
      </TextField>
      <Button
        className="h-8 text-[12px]"
        size="sm"
        type="submit"
        variant="secondary"
      >
        Import from API
      </Button>
    </Form>
  );
}
