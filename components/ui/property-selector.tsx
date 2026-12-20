"use client";

import type { CSSProperties, ReactNode } from "react";

import {
  Autocomplete,
  Header,
  Input,
  ListBox,
  Spinner,
} from "@heroui/react";
import { useEffect, useMemo, useState } from "react";

export type PropertyOption = {
  id: string;
  label: string;
  /** Secondary text under the label: an identifier, a hint, a refusal reason. */
  description?: string;
  /** A colored dot in front of the label (labels, states, cycles). */
  color?: string;
  /** Group heading; options sharing one are listed under it. */
  group?: string;
  /** Shown but not selectable — permission-aware options. */
  disabled?: boolean;
  disabledReason?: string;
  /** Extra words the filter matches on (aliases, identifiers). */
  keywords?: string;
};

export type PropertySelectorProps = {
  /** The property's name: the accessible name of the trigger and the search field. */
  label: string;
  /** Hidden native select carrying the selected keys with the form. */
  name?: string;
  options: PropertyOption[];
  /** Several keys at once (labels, readers); Enter toggles, the list stays open. */
  multiple?: boolean;
  /** Controlled selection (empty when nothing is chosen). */
  value?: string[];
  defaultValue?: string[];
  onChange?: (next: string[]) => void;
  placeholder?: string;
  /** A control that clears the selection once something is picked. */
  clearable?: boolean;
  isDisabled?: boolean;
  isRequired?: boolean;
  /**
   * Server-side search: the caller owns `options` while the list is open, so the
   * built-in filter stands down and every option is shown as given.
   */
  onSearch?: (query: string) => void;
  isLoading?: boolean;
  emptyText?: string;
  /** Replaces the trigger's value text (counts, chips…). */
  renderValue?: (selected: PropertyOption[]) => ReactNode;
  /** Leading glyph in the trigger (an icon). */
  leading?: ReactNode;
  className?: string;
  triggerClassName?: string;
  /** Popover width; the trigger is often a narrow chip, so this is wider by default. */
  popoverWidth?: string;
};

function optionText(option: PropertyOption) {
  return `${option.label} ${option.keywords ?? ""}`.trim();
}

function OptionRow({ option }: { option: PropertyOption }) {
  return (
    <>
      {option.color ? (
        <span
          aria-hidden
          className="inline-block size-2 shrink-0 rounded-full"
          style={{ background: option.color }}
        />
      ) : null}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{option.label}</span>
        {option.disabled && option.disabledReason ? (
          <span className="text-[11px] text-muted">
            {option.disabledReason}
          </span>
        ) : option.description ? (
          <span className="text-[11px] text-muted">{option.description}</span>
        ) : null}
      </span>
      <ListBox.ItemIndicator />
    </>
  );
}

/**
 * The one searchable property selector behind every property popover. A quiet
 * trigger opens a popover with a search field and a list: typing filters, arrows
 * move, Enter accepts, Escape closes and returns focus to the trigger, and in
 * `multiple` mode the list stays open for the next pick. Options marked
 * `disabled` stay visible with their reason, so a permission is explained rather
 * than hidden.
 */
export function PropertySelector({
  label,
  name,
  options,
  multiple = false,
  value,
  defaultValue,
  onChange,
  placeholder,
  clearable = false,
  isDisabled,
  isRequired,
  onSearch,
  isLoading = false,
  emptyText = "No matches",
  renderValue,
  leading,
  className,
  triggerClassName,
  popoverWidth = "min(20rem, calc(100vw - 2rem))",
}: PropertySelectorProps) {
  const controlled = value !== undefined;
  const [internal, setInternal] = useState<string[]>(defaultValue ?? []);
  const selected = controlled ? (value ?? []) : internal;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const byId = useMemo(
    () => new Map(options.map((option) => [option.id, option])),
    [options],
  );
  const chosen = useMemo(
    () =>
      selected
        .map((id) => byId.get(id))
        .filter((option): option is PropertyOption => Boolean(option)),
    [selected, byId],
  );
  const disabledKeys = useMemo(
    () => new Set(options.filter((o) => o.disabled).map((o) => o.id)),
    [options],
  );

  // The search box resets when the popover closes: the next opening lists everything.
  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    const shown =
      onSearch || !q
        ? options
        : options.filter((option) =>
            optionText(option).toLowerCase().includes(q),
          );
    const groups = new Map<string, PropertyOption[]>();

    for (const option of shown) {
      const key = option.group ?? "";
      const list = groups.get(key) ?? [];

      list.push(option);
      groups.set(key, list);
    }

    return [...groups.entries()];
  }, [options, query, onSearch]);
  const grouped = sections.some(([name]) => name !== "");

  function update(next: string[]) {
    if (!controlled) setInternal(next);
    onChange?.(next);
  }

  const valueText = chosen.length
    ? (renderValue ? renderValue(chosen) : chosen.map((o) => o.label).join(", "))
    : null;

  return (
    <Autocomplete
      aria-label={label}
      className={className}
      disabledKeys={disabledKeys}
      isDisabled={isDisabled}
      isRequired={isRequired}
      name={name}
      onChange={(next) => {
        if (next == null) update([]);
        else if (Array.isArray(next)) update(next.map(String));
        else update([String(next)]);
      }}
      onOpenChange={setOpen}
      placeholder={placeholder ?? `No ${label.toLowerCase()}`}
      selectionMode={multiple ? "multiple" : "single"}
      value={multiple ? selected : (selected[0] ?? null)}
      variant="secondary"
    >
      <Autocomplete.Trigger
        className={["min-w-0 max-w-full", triggerClassName]
          .filter(Boolean)
          .join(" ")}
      >
        {leading}
        <Autocomplete.Value>
          {chosen.length ? (
            <span className="truncate text-foreground">{valueText}</span>
          ) : (
            <span className="truncate text-muted">
              {label}
              {placeholder ? ` · ${placeholder}` : ""}
            </span>
          )}
        </Autocomplete.Value>
        {clearable && chosen.length ? (
          <Autocomplete.ClearButton
            aria-label={`Clear ${label.toLowerCase()}`}
          />
        ) : null}
        <Autocomplete.Indicator />
      </Autocomplete.Trigger>
      <Autocomplete.Popover
        className="max-h-80"
        style={{ "--trigger-width": popoverWidth } as CSSProperties}
      >
        <Autocomplete.Filter
          filter={
            onSearch
              ? () => true
              : (text, input) =>
                  text.toLowerCase().includes(input.trim().toLowerCase())
          }
        >
          <div className="px-2 pb-1">
            <Input
              aria-label={`Search ${label.toLowerCase()}`}
              autoComplete="off"
              onChange={(event) => {
                setQuery(event.currentTarget.value);
                onSearch?.(event.currentTarget.value);
              }}
              placeholder="Search…"
              value={query}
              variant="secondary"
            />
          </div>
          <ListBox
            aria-label={label}
            renderEmptyState={() => (
              <div className="px-3 py-2 text-[12px] text-muted">
                {isLoading ? "Searching…" : emptyText}
              </div>
            )}
          >
            {grouped
              ? sections.map(([name, items]) => (
                  <ListBox.Section key={name || "ungrouped"}>
                    {name ? (
                      <Header className="px-2 py-1 text-[11px] font-medium text-muted">
                        {name}
                      </Header>
                    ) : null}
                    {items.map((option) => (
                      <ListBox.Item
                        key={option.id}
                        id={option.id}
                        textValue={optionText(option)}
                      >
                        <OptionRow option={option} />
                      </ListBox.Item>
                    ))}
                  </ListBox.Section>
                ))
              : (sections[0]?.[1] ?? []).map((option) => (
                  <ListBox.Item
                    key={option.id}
                    id={option.id}
                    textValue={optionText(option)}
                  >
                    <OptionRow option={option} />
                  </ListBox.Item>
                ))}
          </ListBox>
          {isLoading ? (
            <div className="flex justify-center pb-2">
              <Spinner size="sm" />
            </div>
          ) : null}
        </Autocomplete.Filter>
      </Autocomplete.Popover>
    </Autocomplete>
  );
}
