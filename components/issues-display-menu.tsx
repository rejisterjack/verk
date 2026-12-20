"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import {
  DisplayChoice,
  DisplayLayoutSwitch,
  DisplayPopover,
  DisplaySection,
  DisplayToggles,
} from "@/components/display-panel";
import { useT } from "@/components/locale-provider";
import {
  GROUP_OPTIONS,
  type GroupBy,
  LIST_PROPERTIES,
  type ListProperty,
  PROPERTY_LABELS,
  SORT_OPTIONS,
  type SortBy,
} from "@/lib/list-display";

/**
 * The Display popover for the list: the same panel as the board's (`board-display-menu.tsx`,
 * both built from `display-panel.tsx`), with the list's own grouping, ordering and row
 * properties. The choice lives in the URL, so it can be shared and saved in a view.
 */
export function IssuesDisplayMenu({
  groupBy,
  subGroupBy = "none",
  hiddenProps = [],
  sortBy,
}: {
  groupBy: GroupBy;
  subGroupBy?: GroupBy;
  hiddenProps?: ListProperty[];
  sortBy: SortBy;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { t } = useT();

  function replace(next: URLSearchParams) {
    const query = next.toString();

    router.replace(`${pathname}${query ? `?${query}` : ""}`);
  }

  function toggleProperty(property: ListProperty) {
    const hidden = new Set(hiddenProps);

    if (hidden.has(property)) hidden.delete(property);
    else hidden.add(property);
    const next = new URLSearchParams(searchParams.toString());

    if (hidden.size) next.set("listHide", [...hidden].join(","));
    else next.delete("listHide");
    replace(next);
  }

  function set(name: "listGroup" | "listSub" | "listSort", value: string) {
    const next = new URLSearchParams(searchParams.toString());
    const isDefault = value === "none" || value === "manual";

    if (isDefault) next.delete(name);
    else next.set(name, value);
    // A sub-group only makes sense under a different group.
    if (
      name === "listGroup" &&
      (value === "none" || next.get("listSub") === value)
    ) {
      next.delete("listSub");
    }
    replace(next);
  }

  return (
    <DisplayPopover
      active={
        groupBy !== "none" ||
        subGroupBy !== "none" ||
        hiddenProps.length > 0 ||
        sortBy !== "manual"
      }
      ariaLabel="List display options"
      open={open}
      onOpenChange={setOpen}
    >
      <DisplayLayoutSwitch current="list" />

      <DisplaySection title={t("display.group")}>
        <DisplayChoice
          options={GROUP_OPTIONS.map((id) => ({
            id,
            label: t(`group.${id}`),
          }))}
          value={groupBy}
          onSelect={(id) => set("listGroup", id)}
        />
      </DisplaySection>

      {groupBy !== "none" ? (
        <DisplaySection title="Sub-group">
          <DisplayChoice
            options={GROUP_OPTIONS.filter((id) => id !== groupBy).map((id) => ({
              id,
              label: t(`group.${id}`),
            }))}
            value={subGroupBy}
            onSelect={(id) => set("listSub", id)}
          />
        </DisplaySection>
      ) : null}

      <DisplaySection title={t("display.sort")}>
        <DisplayChoice
          options={SORT_OPTIONS.map((id) => ({
            id,
            label: t(`sort.${id}`),
          }))}
          value={sortBy}
          onSelect={(id) => set("listSort", id)}
        />
      </DisplaySection>

      <DisplaySection title="Display properties">
        <DisplayToggles
          items={LIST_PROPERTIES.map((id) => ({
            id,
            label: PROPERTY_LABELS[id],
            on: !hiddenProps.includes(id),
          }))}
          onToggle={(id) => toggleProperty(id as ListProperty)}
        />
      </DisplaySection>
    </DisplayPopover>
  );
}
