"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { useT } from "@/components/locale-provider";
import { SelectField } from "@/components/ui/select-field";
import {
  GROUP_OPTIONS,
  type GroupBy,
  SORT_OPTIONS,
  type SortBy,
} from "@/lib/list-display";

/** Group and sort controls for the list. The choice lives in the URL, so it can be shared and saved in a view. */
export function IssuesDisplayMenu({
  groupBy,
  sortBy,
}: {
  groupBy: GroupBy;
  sortBy: SortBy;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { t } = useT();

  function set(name: "listGroup" | "listSort", value: string) {
    const next = new URLSearchParams(searchParams.toString());
    const isDefault = value === "none" || value === "manual";

    if (isDefault) next.delete(name);
    else next.set(name, value);
    const query = next.toString();

    router.replace(`${pathname}${query ? `?${query}` : ""}`);
  }

  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12px] text-muted">
      <span>{t("display.group")}</span>
      <SelectField
        hideLabel
        aria-label={t("display.group")}
        className="min-w-36 max-w-56 shrink"
        fullWidth={false}
        label={t("display.group")}
        name="listGroup"
        options={GROUP_OPTIONS.map((option) => ({
          id: option,
          label: t(`group.${option}`),
        }))}
        placeholder={t("display.group")}
        size="sm"
        value={groupBy}
        onChange={(key) => {
          if (key != null) set("listGroup", String(key));
        }}
      />
      <span>{t("display.sort")}</span>
      <SelectField
        hideLabel
        aria-label={t("display.sort")}
        className="min-w-36 max-w-56 shrink"
        fullWidth={false}
        label={t("display.sort")}
        name="listSort"
        options={SORT_OPTIONS.map((option) => ({
          id: option,
          label: t(`sort.${option}`),
        }))}
        placeholder={t("display.sort")}
        size="sm"
        value={sortBy}
        onChange={(key) => {
          if (key != null) set("listSort", String(key));
        }}
      />
    </div>
  );
}
