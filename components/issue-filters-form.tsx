"use client";

import { BookmarkIcon, MagnifyingGlassIcon } from "@heroicons/react/24/outline";
import {
  Button,
  Checkbox,
  Form,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverDialog,
  TextField,
} from "@heroui/react";
import { useState } from "react";

import { ISSUE_FILTER_PRIORITY_OPTIONS } from "@/components/form-options";
import { SelectField } from "@/components/ui/select-field";
import { SubmitButton } from "@/components/submit-button";

type Workflow = { id: string; name: string };
type Cycle = { id: string; name: string };

export function IssueFiltersForm({
  search,
  workflowStatusId,
  priority,
  cycleId,
  labelGroup,
  workflows,
  cycles,
  activeCycleId,
  labelGroups,
  hidden,
}: {
  search?: string;
  workflowStatusId?: string;
  priority?: string;
  cycleId?: string;
  labelGroup?: string;
  workflows: Workflow[];
  cycles: Cycle[];
  activeCycleId?: string;
  labelGroups: string[];
  hidden: {
    assignee?: string;
    layout?: string;
    view?: string;
    group?: string;
  };
}) {
  const cycleOptions = [
    ...(activeCycleId
      ? [{ id: activeCycleId, label: "Active cycle" as const }]
      : []),
    ...cycles
      .filter((c) => c.id !== activeCycleId)
      .map((c) => ({ id: c.id, label: c.name })),
  ];

  return (
    <form
      data-issue-filters
      className="flex flex-wrap items-center gap-1.5"
      method="get"
      onChange={(event) => {
        const target = event.target as HTMLElement;

        if (
          target.tagName === "SELECT" ||
          target.getAttribute("role") === "combobox"
        ) {
          event.currentTarget.requestSubmit();
        }
      }}
    >
      {hidden.assignee ? (
        <input name="assignee" type="hidden" value={hidden.assignee} />
      ) : null}
      {hidden.layout ? (
        <input name="layout" type="hidden" value={hidden.layout} />
      ) : null}
      {hidden.view ? (
        <input name="view" type="hidden" value={hidden.view} />
      ) : null}
      {hidden.group ? (
        <input name="group" type="hidden" value={hidden.group} />
      ) : null}
      <div className="relative w-40">
        <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-3.5 -translate-y-1/2 text-muted/70" />
        <TextField
          defaultValue={search ?? ""}
          id="issue-filter-search"
          name="search"
        >
          <Label className="sr-only">Search issues</Label>
          <Input
            className="!h-7 !min-h-7 !py-0 !pr-2.5 !pl-7 text-[12px] leading-none"
            placeholder="Search…"
          />
        </TextField>
      </div>
      <SelectField
        clearable
        hideLabel
        className="w-32"
        defaultValue={workflowStatusId ?? undefined}
        fullWidth={false}
        label="Status"
        name="workflowStatusId"
        options={workflows.map((w) => ({ id: w.id, label: w.name }))}
        placeholder="Status"
        size="sm"
      />
      <SelectField
        clearable
        hideLabel
        className="w-32"
        defaultValue={priority ?? undefined}
        fullWidth={false}
        label="Priority"
        name="priority"
        options={ISSUE_FILTER_PRIORITY_OPTIONS.filter((o) => o.id !== "")}
        placeholder="Priority"
        size="sm"
      />
      <SelectField
        clearable
        hideLabel
        className="w-36"
        defaultValue={cycleId ?? undefined}
        fullWidth={false}
        label="Cycle"
        name="cycleId"
        options={cycleOptions}
        placeholder="Cycle"
        size="sm"
      />
      {labelGroups.length ? (
        <SelectField
          clearable
          hideLabel
          className="w-32"
          defaultValue={labelGroup ?? undefined}
          fullWidth={false}
          label="Label group"
          name="labelGroup"
          options={labelGroups.map((group) => ({ id: group, label: group }))}
          placeholder="Labels"
          size="sm"
        />
      ) : null}
    </form>
  );
}

export function SaveViewForm({
  action,
}: {
  action: (formData: FormData) => void | Promise<void>;
}) {
  const [open, setOpen] = useState(false);

  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
      <Button
        className="ml-auto h-7 gap-1 px-2 text-[12px] text-muted data-[hover=true]:bg-muted/60 data-[hover=true]:text-foreground"
        size="sm"
        variant="ghost"
      >
        <BookmarkIcon className="size-3.5" />
        Save view
      </Button>
      <PopoverContent className="w-64" placement="bottom end">
        <PopoverDialog>
          <Form
            action={action}
            className="flex flex-col gap-2.5 p-3"
            onSubmit={() => setOpen(false)}
          >
            <p className="text-[12px] font-semibold">Save current view</p>
            <TextField name="name">
              <Label
                className="text-[11px] text-muted"
                htmlFor="save-view-name"
              >
                Name
              </Label>
              <Input
                className="!h-8 !min-h-8 !px-2.5 !py-0 text-[12px] leading-none"
                id="save-view-name"
                placeholder="e.g. My sprint"
              />
            </TextField>
            <Checkbox defaultSelected name="shared" value="on">
              <Checkbox.Content>
                <Checkbox.Control>
                  <Checkbox.Indicator />
                </Checkbox.Control>
                <Label className="text-[12px] text-muted">
                  Shared with team
                </Label>
              </Checkbox.Content>
            </Checkbox>
            <SubmitButton
              className="h-8 w-full text-[12px]"
              size="sm"
              type="submit"
            >
              Save view
            </SubmitButton>
          </Form>
        </PopoverDialog>
      </PopoverContent>
    </Popover>
  );
}
