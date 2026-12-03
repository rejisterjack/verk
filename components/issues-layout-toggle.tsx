"use client";

import { QueueListIcon, ViewColumnsIcon } from "@heroicons/react/24/outline";
import { Tabs } from "@heroui/react";
import { useRouter, useSearchParams } from "next/navigation";

function hrefWith(
  teamSlug: string,
  current: URLSearchParams,
  patch: Record<string, string | null>,
) {
  const next = new URLSearchParams(current.toString());

  for (const [key, value] of Object.entries(patch)) {
    if (value == null || value === "") next.delete(key);
    else next.set(key, value);
  }

  const query = next.toString();

  return `/t/${teamSlug}/issues${query ? `?${query}` : ""}`;
}

/** Compact tab styling so the switcher matches the 28px toolbar controls. */
const tabClass = "!h-6 !min-h-6 !gap-1 !px-2.5 !text-[12px]";

/** Crisp List / Board layout switcher matching toolbar height. */
export function IssuesLayoutToggle({
  teamSlug,
  mine,
  layout,
}: {
  teamSlug: string;
  mine: boolean;
  layout: "list" | "board";
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const hrefs = {
    list: hrefWith(teamSlug, searchParams, {
      layout: null,
      group: null,
      boardSort: null,
      ...(mine ? { assignee: "me" } : {}),
    }),
    board: hrefWith(teamSlug, searchParams, {
      layout: "board",
      ...(mine ? { assignee: "me" } : {}),
    }),
  } as const;

  return (
    <Tabs
      className="shrink-0"
      selectedKey={layout}
      onSelectionChange={(key) => {
        router.push(hrefs[key as keyof typeof hrefs]);
      }}
    >
      <Tabs.ListContainer>
        <Tabs.List aria-label="Layout" className="!p-0.5">
          <Tabs.Tab className={tabClass} id="list">
            <QueueListIcon className="size-3.5" />
            <span>List</span>
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab className={tabClass} id="board">
            <ViewColumnsIcon className="size-3.5" />
            <span>Board</span>
            <Tabs.Indicator />
          </Tabs.Tab>
        </Tabs.List>
      </Tabs.ListContainer>
    </Tabs>
  );
}
