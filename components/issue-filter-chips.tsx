"use client";

import { FunnelIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { Button, Popover, PopoverContent, PopoverDialog } from "@heroui/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

export type FilterChipField = {
  /** The URL parameter the list page already reads (`priority`, `workflowStatusId`, ...). */
  param: string;
  label: string;
  options: { id: string; label: string }[];
  value?: string;
};

/**
 * Linear's filter bar: each active filter is a removable chip, and one "Filter" button adds
 * another (pick a field, then a value). The filters live in the URL under the same parameters
 * the selects used, so links, saved views and the server query are unchanged.
 */
export function IssueFilterChips({ fields }: { fields: FilterChipField[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState<FilterChipField | null>(null);

  const active = fields.filter((field) => field.value);
  const available = fields.filter(
    (field) => !field.value && field.options.length > 0,
  );

  function write(param: string, value: string | null) {
    const next = new URLSearchParams(searchParams.toString());

    if (value) next.set(param, value);
    else next.delete(param);
    next.delete("cursor");
    const query = next.toString();

    router.replace(`${pathname}${query ? `?${query}` : ""}`);
  }

  return (
    <div
      data-issue-filter-chips
      className="flex flex-wrap items-center gap-1.5"
    >
      {active.map((field) => {
        const shown =
          field.options.find((option) => option.id === field.value)?.label ??
          field.value;

        return (
          <span
            key={field.param}
            className="inline-flex h-7 items-center gap-1 rounded-md border border-accent/40 bg-accent-soft pr-1 pl-2 text-[12px] font-medium text-accent-soft-foreground"
          >
            <span className="text-muted">{field.label}</span>
            <span>{shown}</span>
            <button
              aria-label={`Remove ${field.label} filter`}
              className="inline-flex size-5 items-center justify-center rounded text-muted hover:bg-default hover:text-foreground"
              type="button"
              onClick={() => write(field.param, null)}
            >
              <XMarkIcon className="size-3" />
            </button>
          </span>
        );
      })}
      {available.length > 0 ? (
        <Popover
          isOpen={open}
          onOpenChange={(next) => {
            setOpen(next);
            if (!next) setPicking(null);
          }}
        >
          <Button
            aria-label="Add filter"
            className="h-7 rounded-md px-1.5 text-muted hover:text-foreground"
            size="sm"
            variant="outline"
          >
            <FunnelIcon className="size-3.5" />
          </Button>
          <PopoverContent
            className="w-56 max-w-[calc(100vw-2rem)]"
            placement="bottom start"
          >
            <PopoverDialog className="p-0">
              <div className="flex max-h-72 flex-col gap-0.5 overflow-y-auto p-1.5 text-[12px]">
                {picking ? (
                  <>
                    <button
                      className="rounded-md px-2 py-1 text-left text-muted hover:bg-default hover:text-foreground"
                      type="button"
                      onClick={() => setPicking(null)}
                    >
                      ← {picking.label}
                    </button>
                    {picking.options.map((option) => (
                      <button
                        key={option.id}
                        className="rounded-md px-2 py-1 text-left text-foreground hover:bg-default"
                        type="button"
                        onClick={() => {
                          write(picking.param, option.id);
                          setPicking(null);
                          setOpen(false);
                        }}
                      >
                        {option.label}
                      </button>
                    ))}
                  </>
                ) : (
                  <>
                    {available.map((field) => (
                      <button
                        key={field.param}
                        className="rounded-md px-2 py-1 text-left text-foreground hover:bg-default"
                        type="button"
                        onClick={() => setPicking(field)}
                      >
                        {field.label}
                      </button>
                    ))}
                    {available.length > 0 ? (
                      <div className="my-1 border-t border-separator" />
                    ) : null}
                    <button
                      className="rounded-md px-2 py-1 text-left text-muted hover:bg-default hover:text-foreground"
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        window.dispatchEvent(
                          new CustomEvent("verk:open-filter-builder"),
                        );
                      }}
                    >
                      Advanced filters…
                    </button>
                  </>
                )}
              </div>
            </PopoverDialog>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  );
}
