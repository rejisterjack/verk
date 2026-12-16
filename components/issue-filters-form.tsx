"use client";

import {
  BookmarkIcon,
  MagnifyingGlassIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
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
import NextLink from "next/link";
import { useRef, useState } from "react";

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
  clearHref,
  hasActiveFilters = false,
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
  clearHref?: string;
  hasActiveFilters?: boolean;
  hidden: {
    assignee?: string;
    layout?: string;
    view?: string;
    group?: string;
    boardSort?: string;
  };
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [searchValue, setSearchValue] = useState(search ?? "");
  const cycleOptions = [
    ...(activeCycleId
      ? [{ id: activeCycleId, label: "Active cycle" as const }]
      : []),
    ...cycles
      .filter((c) => c.id !== activeCycleId)
      .map((c) => ({ id: c.id, label: c.name })),
  ];

  // HeroUI/React Aria updates its hidden native <select> programmatically, which
  // never dispatches a DOM change event — so the form-level onChange never fires.
  // Submit from the SelectField's React callback instead, one frame later so the
  // committed select value is what gets submitted.
  const submitAfterCommit = () => {
    window.requestAnimationFrame(() => formRef.current?.requestSubmit());
  };

  return (
    <form
      ref={formRef}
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
      {hidden.boardSort ? (
        <input name="boardSort" type="hidden" value={hidden.boardSort} />
      ) : null}
      <div className="relative w-44">
        <MagnifyingGlassIcon className="pointer-events-none absolute top-1/2 left-2.5 z-10 size-3.5 -translate-y-1/2 text-muted" />
        <TextField
          id="issue-filter-search"
          name="search"
          value={searchValue}
          onChange={setSearchValue}
        >
          <Label className="sr-only">Search issues</Label>
          <Input
            className="!h-7 !min-h-7 !py-0 !pr-6 !pl-7 text-[12px] leading-none"
            placeholder="Search… (F)"
          />
        </TextField>
        {searchValue ? (
          <button
            aria-label="Clear search"
            className="absolute top-1/2 right-1.5 z-10 inline-flex size-4 -translate-y-1/2 items-center justify-center rounded text-muted hover:bg-default hover:text-foreground"
            type="button"
            onClick={() => {
              setSearchValue("");
              window.requestAnimationFrame(() =>
                formRef.current?.requestSubmit(),
              );
            }}
          >
            <XMarkIcon className="size-3" />
          </button>
        ) : null}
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
        onChange={submitAfterCommit}
      />
      <SelectField
        clearable
        hideLabel
        className="w-28"
        defaultValue={priority ?? undefined}
        fullWidth={false}
        label="Priority"
        name="priority"
        options={ISSUE_FILTER_PRIORITY_OPTIONS.filter((o) => o.id !== "")}
        placeholder="Priority"
        size="sm"
        onChange={submitAfterCommit}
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
        onChange={submitAfterCommit}
      />
      {labelGroups.length ? (
        <SelectField
          clearable
          hideLabel
          className="w-28"
          defaultValue={labelGroup ?? undefined}
          fullWidth={false}
          label="Label group"
          name="labelGroup"
          options={labelGroups.map((group) => ({ id: group, label: group }))}
          placeholder="Labels"
          size="sm"
          onChange={submitAfterCommit}
        />
      ) : null}
      {hasActiveFilters && clearHref ? (
        <NextLink
          className="inline-flex h-7 items-center gap-1 rounded-md border border-separator/80 bg-surface/80 px-2 text-[12px] font-medium text-muted transition-colors hover:border-separator hover:bg-default hover:text-foreground"
          href={clearHref}
        >
          <XMarkIcon className="size-3" />
          <span>Clear</span>
        </NextLink>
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
  const [name, setName] = useState("");

  return (
    <Popover isOpen={open} onOpenChange={setOpen}>
      <Button
        className="ml-auto h-7 gap-1 rounded-md px-2 text-[12px] text-muted data-[hover=true]:bg-default data-[hover=true]:text-foreground"
        size="sm"
        variant="ghost"
      >
        <BookmarkIcon className="size-3.5" />
        Save view
      </Button>
      <PopoverContent
        className="w-64 max-w-[calc(100vw-2rem)]"
        placement="bottom end"
      >
        <PopoverDialog>
          <Form
            action={action}
            className="flex flex-col gap-2.5 p-3"
            onSubmit={() => {
              setOpen(false);
              setName("");
            }}
          >
            <p className="text-[12px] font-semibold">Save current view</p>
            <TextField isRequired name="name" value={name} onChange={setName}>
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
                <Label className="!text-[12px] !font-medium text-muted">
                  Shared with team
                </Label>
              </Checkbox.Content>
            </Checkbox>
            <SubmitButton
              className="h-8 w-full text-[12px]"
              isDisabled={!name.trim()}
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
