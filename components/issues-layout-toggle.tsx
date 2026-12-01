"use client";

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
const tabClass = "!h-6 !min-h-6 !px-2.5 !text-[12px]";

/** List / Board / Priority / Project switcher, as HeroUI tabs that navigate. */
export function IssuesLayoutToggle({
  teamSlug,
  mine,
  layout,
  group,
}: {
  teamSlug: string;
  mine: boolean;
  layout: "list" | "board";
  group?: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const hrefs = {
    list: hrefWith(teamSlug, searchParams, {
      layout: null,
      group: null,
      ...(mine ? { assignee: "me" } : {}),
    }),
    board: hrefWith(teamSlug, searchParams, {
      layout: "board",
      group: null,
      ...(mine ? { assignee: "me" } : {}),
    }),
    priority: hrefWith(teamSlug, searchParams, {
      layout: "board",
      group: "priority",
      ...(mine ? { assignee: "me" } : {}),
    }),
    project: hrefWith(teamSlug, searchParams, {
      layout: "board",
      group: "project",
      ...(mine ? { assignee: "me" } : {}),
    }),
  } as const;

  const selectedKey =
    layout === "list"
      ? "list"
      : group === "priority"
        ? "priority"
        : group === "project"
          ? "project"
          : "board";

  return (
    <Tabs
      className="shrink-0"
      selectedKey={selectedKey}
      onSelectionChange={(key) => {
        router.push(hrefs[key as keyof typeof hrefs]);
      }}
    >
      <Tabs.ListContainer>
        <Tabs.List aria-label="Layout" className="!p-0.5">
          <Tabs.Tab className={tabClass} id="list">
            List
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab className={tabClass} id="board">
            Board
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab className={tabClass} id="priority">
            Priority
            <Tabs.Indicator />
          </Tabs.Tab>
          <Tabs.Tab className={tabClass} id="project">
            Project
            <Tabs.Indicator />
          </Tabs.Tab>
        </Tabs.List>
      </Tabs.ListContainer>
    </Tabs>
  );
}
