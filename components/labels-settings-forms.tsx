"use client";

import { Input, Label, TextField } from "@heroui/react";
import { useRef } from "react";

import { ActionForm } from "@/components/ui/action-form";
import { SubmitButton as Button } from "@/components/submit-button";

const compactInput = "!h-7 !min-h-7 !px-2.5 !py-0 text-[12px] leading-none";

export function CreateLabelForm({
  action,
  canShare = false,
}: {
  action: (formData: FormData) => Promise<unknown>;
  /** Offered to workspace admins: the label or group becomes usable from every team. */
  canShare?: boolean;
}) {
  const formRef = useRef<HTMLFormElement>(null);

  return (
    <ActionForm
      ref={formRef}
      data-compact-form
      action={action}
      className="flex flex-wrap items-end gap-2"
      successMessage="Label added"
      onSuccess={() => {
        // A successful add publishes a new row. Clear the composer so the next
        // label never starts from the previous one's name and colour. A failed
        // add never gets here, so the input keeps what was typed.
        formRef.current?.reset();
      }}
    >
      <TextField isRequired className="min-w-32 flex-1" name="name">
        <Label className="text-[12px] text-muted">Name</Label>
        <Input className={compactInput} placeholder="bug" />
      </TextField>
      <TextField className="w-28" name="group">
        <Label className="text-[12px] text-muted">Group</Label>
        <Input className={compactInput} placeholder="group" />
      </TextField>
      <label className="inline-flex items-center gap-2 py-1 text-xs text-muted">
        <input type="checkbox" name="isGroup" className="accent-accent" />
        Create a group
      </label>
      {canShare && (
        <label className="inline-flex items-center gap-2 py-1 text-xs text-muted">
          <input
            type="checkbox"
            name="scope"
            value="workspace"
            className="accent-accent"
          />
          Share with the workspace
        </label>
      )}
      <TextField name="color" type="color">
        <Label className="text-[12px] text-muted">Color</Label>
        <Input className="!h-7 !min-h-7 !w-12 !p-0.5" />
      </TextField>
      <Button className="h-7 px-2.5 text-[12px]" size="sm" type="submit">
        Add
      </Button>
    </ActionForm>
  );
}

export function RenameLabelForm({
  action,
  id,
  name,
  group,
  color,
}: {
  action: (formData: FormData) => Promise<unknown>;
  id: string;
  name: string;
  group: string | null;
  color: string;
}) {
  return (
    <ActionForm
      data-compact-form
      action={action}
      className="flex flex-1 flex-wrap items-end gap-2"
      successMessage="Label saved"
    >
      <input name="id" type="hidden" value={id} />
      <TextField className="min-w-32 flex-1" defaultValue={name} name="name">
        <Label className="sr-only">Name</Label>
        <Input className={compactInput} />
      </TextField>
      <TextField className="w-28" defaultValue={group ?? ""} name="group">
        <Label className="sr-only">Group</Label>
        <Input className={compactInput} placeholder="group" />
      </TextField>
      {/* Colour is editable in place; it used to be fixed at creation. */}
      <TextField
        className="w-16"
        defaultValue={color}
        name="color"
        type="color"
      >
        <Label className="sr-only">Color</Label>
        <Input className="!h-7 !min-h-7 !w-12 !p-0.5" />
      </TextField>
      <Button
        className="h-7 px-2 text-[12px]"
        size="sm"
        type="submit"
        variant="ghost"
      >
        Save
      </Button>
    </ActionForm>
  );
}
