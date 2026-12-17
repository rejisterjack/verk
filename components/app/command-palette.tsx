"use client";

import { Button, Input } from "@heroui/react";
import { Command } from "cmdk";
import { useTheme } from "next-themes";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { toggleFavoriteAction } from "@/lib/actions/favorites";
import { estimateOptions, normalizeScale } from "@/lib/estimate-points";
import { branchName } from "@/lib/github-events";
import { parseIssueQuery } from "@/lib/issue-query";
import { PRIORITY_LABELS, STATUS_LABELS } from "@/lib/labels";
import { formatIssueKey } from "@/lib/team-key";
import { useTeamKey } from "@/components/team-key-provider";

type SearchIssue = {
  id: string;
  number: number;
  title: string;
  status: string;
  priority: string;
  assigneeId: string | null;
};

type SearchHit = {
  kind: string;
  id: string;
  title: string;
  subtitle?: string;
  snippet?: string;
  href: string;
  number?: number;
  status?: string;
  priority?: string;
};

const KIND_HEADINGS: Record<string, string> = {
  issue: "Issues",
  project: "Projects",
  initiative: "Initiatives",
  doc: "Docs",
  customer: "Customers",
  cycle: "Cycles",
  person: "People",
};

type Member = { id: string; name: string | null; email: string };

export function CommandPalette({
  teamSlug,
  teamId,
  open,
  onOpenChange,
  onCreateIssue,
  estimateScale,
}: {
  estimateScale?: string | null;
  teamSlug: string;
  teamId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreateIssue: () => void;
}) {
  const router = useRouter();
  const { setTheme } = useTheme();
  const teamKey = useTeamKey(teamSlug);
  const base = `/t/${teamSlug}`;
  const [query, setQuery] = useState("");
  const [issues, setIssues] = useState<SearchIssue[]>([]);
  const [otherHits, setOtherHits] = useState<SearchHit[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [selectedIssue, setSelectedIssue] = useState<SearchIssue | null>(null);
  // Which list the issue actions show: the root, or one picker (label, project...).
  const [page, setPage] = useState<
    "root" | "label" | "estimate" | "project" | "cycle" | "due"
  >("root");
  const [labelOpts, setLabelOpts] = useState<{ id: string; name: string }[]>(
    [],
  );
  const [projectOpts, setProjectOpts] = useState<
    { id: string; name: string }[]
  >([]);
  const [cycleOpts, setCycleOpts] = useState<{ id: string; name: string }[]>(
    [],
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [savingView, setSavingView] = useState(false);
  const [viewName, setViewName] = useState("");

  const go = useCallback(
    (path: string) => {
      onOpenChange(false);
      setSelectedIssue(null);
      setSavingView(false);
      setViewName("");
      setQuery("");
      router.push(path);
    },
    [onOpenChange, router],
  );

  useEffect(() => {
    if (!open || !teamId) return;
    void fetch(`/api/teams/${teamId}/members`, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.members) {
          setMembers(
            data.members.map((m: { user: Member }) => m.user ?? m) as Member[],
          );
        }
      })
      .catch(() => undefined);
  }, [open, teamId]);

  useEffect(() => {
    if (!open || !teamId) return;
    const load = (
      path: string,
      key: string,
      set: (rows: { id: string; name: string }[]) => void,
    ) =>
      void fetch(`/api/teams/${teamId}/${path}`, { credentials: "same-origin" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (Array.isArray(data?.[key])) set(data[key]);
        })
        .catch(() => undefined);

    load("labels", "labels", setLabelOpts);
    load("projects", "projects", setProjectOpts);
    load("cycles", "cycles", setCycleOpts);
  }, [open, teamId]);

  useEffect(() => {
    if (!open || !teamId) return;
    if (query.trim().length < 1) {
      setIssues([]);
      setOtherHits([]);

      return;
    }
    const controller = new AbortController();
    const handle = window.setTimeout(() => {
      void fetch(
        `/api/teams/${teamId}/search?q=${encodeURIComponent(query)}&limit=24`,
        { credentials: "same-origin", signal: controller.signal },
      )
        .then((r) => (r.ok ? r.json() : null))
        .then((data: { hits?: SearchHit[] } | null) => {
          const hits = data?.hits ?? [];

          setIssues(
            hits
              .filter((hit) => hit.kind === "issue" && hit.number != null)
              .slice(0, 8)
              .map((hit) => ({
                id: hit.id,
                number: hit.number!,
                title: hit.title,
                status: hit.status ?? "",
                priority: hit.priority ?? "",
                assigneeId: null,
              })),
          );
          setOtherHits(hits.filter((hit) => hit.kind !== "issue").slice(0, 12));
        })
        .catch(() => {
          setIssues([]);
          setOtherHits([]);
        });
    }, 150);

    return () => {
      window.clearTimeout(handle);
      controller.abort();
    };
  }, [query, open, teamId]);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setSelectedIssue(null);
      setPage("root");
      setNotice(null);
      setSavingView(false);
      setViewName("");
    }
  }, [open]);

  async function patchIssue(issueId: string, body: Record<string, unknown>) {
    await fetch(`/api/teams/${teamId}/issues/${issueId}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    onOpenChange(false);
    router.refresh();
  }

  async function submitSaveView() {
    const name = viewName.trim();

    if (!name) return;
    const params = new URLSearchParams(window.location.search);
    const textQuery = params.get("filter");
    let filterJson: Record<string, unknown> = {};

    if (textQuery) {
      try {
        filterJson = { version: 2, filter: parseIssueQuery(textQuery) };
      } catch {
        return;
      }
    } else {
      for (const key of [
        "status",
        "priority",
        "cycleId",
        "search",
        "assignee",
      ]) {
        const v = params.get(key);

        if (v) filterJson[key === "assignee" ? "assigneeId" : key] = v;
      }
    }
    await fetch(`/api/teams/${teamId}/views`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        filterJson,
        layout: params.get("layout") === "board" ? "BOARD" : "LIST",
        pinned: true,
      }),
    });
    onOpenChange(false);
    setSavingView(false);
    setViewName("");
    router.refresh();
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/40 pt-[15vh] px-4">
      <Button
        aria-label="Close command menu"
        className="absolute inset-0 h-auto w-full cursor-default rounded-none bg-transparent hover:bg-transparent"
        variant="ghost"
        onPress={() => onOpenChange(false)}
      />
      <Command
        className="relative z-10 w-full max-w-lg overflow-hidden rounded-xl border border-separator bg-background shadow-2xl"
        label="Command menu"
        shouldFilter={!selectedIssue && !savingView}
        onKeyDown={(event) => {
          // The palette's own input swallows Escape before the shell sees it: a sub-page goes
          // back one step, the root closes the menu.
          if (event.key !== "Escape") return;
          event.preventDefault();
          event.stopPropagation();
          if (page !== "root") setPage("root");
          else if (selectedIssue) setSelectedIssue(null);
          else onOpenChange(false);
        }}
      >
        {savingView ? (
          <div className="border-b border-separator px-4 py-3">
            <p className="mb-2 text-[12px] text-muted">
              Save current filters as view
            </p>
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void submitSaveView();
              }}
            >
              <Input
                // eslint-disable-next-line jsx-a11y/no-autofocus -- intentional when save-view mode opens
                autoFocus
                className="min-w-0 flex-1 !px-3 !py-1.5 !text-sm"
                placeholder="View name…"
                value={viewName}
                onChange={(e) => setViewName(e.target.value)}
              />
              <Button className="px-3 py-1.5 text-[13px]" type="submit">
                Save
              </Button>
              <Button
                className="px-2 py-1.5 text-[13px] text-muted hover:text-foreground"
                size="sm"
                variant="ghost"
                onPress={() => {
                  setSavingView(false);
                  setViewName("");
                }}
              >
                Cancel
              </Button>
            </form>
          </div>
        ) : (
          <Command.Input
            ref={(el) => {
              el?.focus();
            }}
            className="w-full border-b border-separator bg-transparent px-4 py-3 text-sm outline-none"
            placeholder={
              selectedIssue
                ? `Actions for ${teamKey}-${selectedIssue.number}…`
                : "Search, or try assignee:me status:todo…"
            }
            value={query}
            onValueChange={setQuery}
          />
        )}
        {!savingView ? (
          <Command.List className="max-h-80 overflow-auto p-2 text-sm">
            <Command.Empty className="px-3 py-6 text-center text-muted">
              No results
            </Command.Empty>

            {selectedIssue ? (
              <IssueActions
                base={base}
                cycleOpts={cycleOpts}
                estimateScale={estimateScale}
                go={go}
                issue={selectedIssue}
                labelOpts={labelOpts}
                members={members}
                notice={notice}
                page={page}
                patchIssue={patchIssue}
                projectOpts={projectOpts}
                setNotice={setNotice}
                setPage={setPage}
                teamId={teamId}
                teamKey={teamKey}
                teamSlug={teamSlug}
                onBack={() => {
                  setSelectedIssue(null);
                  setQuery("");
                  setPage("root");
                }}
              />
            ) : (
              <>
                {issues.length ? (
                  <Command.Group
                    className="text-[11px] font-medium text-muted"
                    heading="Issues"
                  >
                    {issues.map((issue) => (
                      <Command.Item
                        key={issue.id}
                        className="flex cursor-pointer items-center justify-between rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                        value={`${issue.number} ${issue.title}`}
                        onSelect={() => {
                          setSelectedIssue(issue);
                          setQuery("");
                        }}
                      >
                        <span className="truncate">
                          <span className="font-mono text-muted">
                            {teamKey}-{issue.number}
                          </span>{" "}
                          {issue.title}
                        </span>
                        <Button
                          className="ml-2 h-4 shrink-0 px-0 text-[11px] text-accent"
                          size="sm"
                          variant="ghost"
                          onClick={(e) => e.stopPropagation()}
                          onPress={() => go(`${base}/issues/${issue.number}`)}
                        >
                          Open
                        </Button>
                      </Command.Item>
                    ))}
                  </Command.Group>
                ) : null}
                {Object.entries(KIND_HEADINGS)
                  .filter(([kind]) => kind !== "issue")
                  .map(([kind, heading]) => {
                    const rows = otherHits.filter((hit) => hit.kind === kind);

                    return rows.length ? (
                      <Command.Group
                        key={kind}
                        className="mt-2 text-[11px] font-medium text-muted"
                        heading={heading}
                      >
                        {rows.map((hit) => (
                          <Command.Item
                            key={`${kind}-${hit.id}`}
                            className="flex cursor-pointer flex-col rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                            value={`${hit.kind} ${hit.title} ${hit.id}`}
                            onSelect={() => go(hit.href)}
                          >
                            <span className="truncate">{hit.title}</span>
                            {hit.snippet || hit.subtitle ? (
                              <span className="truncate text-[11px] font-normal normal-case text-muted">
                                {hit.snippet || hit.subtitle}
                              </span>
                            ) : null}
                          </Command.Item>
                        ))}
                      </Command.Group>
                    ) : null;
                  })}
                <Command.Group
                  className="text-[11px] font-medium text-muted"
                  heading="Navigate"
                >
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => go(`${base}/inbox`)}
                  >
                    Go to Inbox
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => go(`${base}/issues?assignee=me`)}
                  >
                    Go to My issues
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => go(`${base}/triage`)}
                  >
                    Go to Triage
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => go(`${base}/issues`)}
                  >
                    Go to Issues
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => go(`${base}/issues?layout=board`)}
                  >
                    Go to Board
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => go(`${base}/projects`)}
                  >
                    Go to Projects
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => go(`${base}/initiatives`)}
                  >
                    Go to Initiatives
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => go(`${base}/cycles`)}
                  >
                    Go to Cycles
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => go(`${base}/timeline`)}
                  >
                    Go to Timeline
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => go(`${base}/drafts`)}
                  >
                    Go to Drafts
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => go(`${base}/settings/import`)}
                  >
                    Import from Linear
                  </Command.Item>
                </Command.Group>
                <Command.Group
                  className="mt-2 text-[11px] font-medium text-muted"
                  heading="Actions"
                >
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => {
                      onOpenChange(false);
                      onCreateIssue();
                    }}
                  >
                    Create issue
                  </Command.Item>
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    onSelect={() => {
                      setSavingView(true);
                      setViewName("");
                    }}
                  >
                    Save current filters as view
                  </Command.Item>
                </Command.Group>
                <Command.Group
                  className="mt-2 text-[11px] font-medium text-muted"
                  heading="Appearance"
                >
                  {(
                    [
                      ["light", "Switch to light theme"],
                      ["dark", "Switch to dark theme"],
                      ["system", "Match system theme"],
                    ] as const
                  ).map(([value, label]) => (
                    <Command.Item
                      key={value}
                      className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                      value={`theme ${label}`}
                      onSelect={() => {
                        setTheme(value);
                        onOpenChange(false);
                      }}
                    >
                      {label}
                    </Command.Item>
                  ))}
                  <Command.Item
                    className="flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15"
                    value="appearance accent color density settings"
                    onSelect={() => go(`${base}/settings/appearance`)}
                  >
                    Appearance settings (accent, density)
                  </Command.Item>
                </Command.Group>
              </>
            )}
          </Command.List>
        ) : null}
      </Command>
    </div>
  );
}

type PickerOpt = { id: string; name: string };

const ITEM =
  "flex cursor-pointer items-center rounded-md px-3 py-1.5 text-[13px] aria-selected:bg-accent/15";
const GROUP = "text-[11px] font-medium text-muted";

/**
 * What the palette can do to one issue. A root list of actions, and a page per picker (label,
 * estimate, project, cycle, due date) so the root stays short and the picker can be searched.
 */
function IssueActions({
  base,
  cycleOpts,
  estimateScale,
  go,
  issue,
  labelOpts,
  members,
  notice,
  onBack,
  page,
  patchIssue,
  projectOpts,
  setNotice,
  setPage,
  teamId,
  teamKey,
  teamSlug,
}: {
  base: string;
  cycleOpts: PickerOpt[];
  estimateScale?: string | null;
  go: (path: string) => void;
  issue: SearchIssue;
  labelOpts: PickerOpt[];
  members: Member[];
  notice: string | null;
  onBack: () => void;
  page: "root" | "label" | "estimate" | "project" | "cycle" | "due";
  patchIssue: (id: string, body: Record<string, unknown>) => Promise<void>;
  projectOpts: PickerOpt[];
  setNotice: (message: string | null) => void;
  setPage: (
    page: "root" | "label" | "estimate" | "project" | "cycle" | "due",
  ) => void;
  teamId: string;
  teamKey: string;
  teamSlug: string;
}) {
  const key = formatIssueKey(teamKey, issue.number);
  const [due, setDue] = useState("");

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`Copied ${what}`);
    } catch {
      setNotice("Could not copy");
    }
  }

  async function setLabels(labelId: string) {
    const current = await fetch(`/api/teams/${teamId}/issues/${issue.id}`, {
      credentials: "same-origin",
    })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    const ids = new Set<string>(
      (current?.labels ?? []).map(
        (row: { labelId?: string; label?: { id: string } }) =>
          row.labelId ?? row.label?.id ?? "",
      ),
    );

    if (ids.has(labelId)) ids.delete(labelId);
    else ids.add(labelId);
    await fetch(`/api/teams/${teamId}/issues/${issue.id}/labels`, {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ labelIds: [...ids].filter(Boolean) }),
    });
    await patchIssue(issue.id, {});
  }

  async function toggleSubscription() {
    const url = `/api/teams/${teamId}/issues/${issue.id}/subscription`;
    const state = await fetch(url, { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
    const on = Boolean(state?.subscribed);

    await fetch(url, {
      method: on ? "DELETE" : "POST",
      credentials: "same-origin",
    });
    setNotice(on ? "Unsubscribed" : "Subscribed");
  }

  async function favorite() {
    const result = await toggleFavoriteAction(teamSlug, "issue", issue.id);

    setNotice(
      result && "error" in result && result.error
        ? String(result.error)
        : "Favorite updated",
    );
  }

  if (page !== "root") {
    const back = (
      <Command.Item className={ITEM} onSelect={() => setPage("root")}>
        ← Back
      </Command.Item>
    );

    if (page === "due") {
      return (
        <Command.Group className={GROUP} heading="Due date">
          <form
            className="flex gap-2 px-3 py-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              void patchIssue(issue.id, { dueDate: due || null });
            }}
          >
            <input
              aria-label="Due date"
              className="min-w-0 flex-1 rounded-md border border-separator bg-background px-2 py-1 text-[13px]"
              type="date"
              value={due}
              onChange={(event) => setDue(event.target.value)}
            />
            <Button size="sm" type="submit">
              Set
            </Button>
          </form>
          <Command.Item
            className={ITEM}
            onSelect={() => void patchIssue(issue.id, { dueDate: null })}
          >
            Clear due date
          </Command.Item>
          {back}
        </Command.Group>
      );
    }
    const rows =
      page === "label"
        ? labelOpts
        : page === "project"
          ? projectOpts
          : page === "cycle"
            ? cycleOpts
            : estimateOptions(normalizeScale(estimateScale)).map((option) => ({
                id: option.id,
                name: option.label,
              }));
    const heading = {
      label: "Toggle label",
      project: "Set project",
      cycle: "Set cycle",
      estimate: "Set estimate",
    }[page];

    return (
      <Command.Group className={GROUP} heading={heading}>
        {page === "project" || page === "cycle" ? (
          <Command.Item
            className={ITEM}
            onSelect={() =>
              void patchIssue(issue.id, {
                [page === "project" ? "projectId" : "cycleId"]: null,
              })
            }
          >
            {page === "project" ? "No project" : "No cycle"}
          </Command.Item>
        ) : null}
        {rows.map((row) => (
          <Command.Item
            key={row.id}
            className={ITEM}
            value={`${heading} ${row.name}`}
            onSelect={() => {
              if (page === "label") void setLabels(row.id);
              else if (page === "estimate") {
                void patchIssue(issue.id, { estimate: row.id });
              } else {
                void patchIssue(issue.id, {
                  [page === "project" ? "projectId" : "cycleId"]: row.id,
                });
              }
            }}
          >
            {row.name}
          </Command.Item>
        ))}
        {back}
      </Command.Group>
    );
  }

  return (
    <>
      {notice ? (
        <p className="px-3 py-1.5 text-[12px] text-accent" role="status">
          {notice}
        </p>
      ) : null}
      <Command.Group className={GROUP} heading="Set status">
        {Object.entries(STATUS_LABELS).map(([value, label]) => (
          <Command.Item
            key={value}
            className={ITEM}
            onSelect={() => void patchIssue(issue.id, { status: value })}
          >
            Status → {label}
          </Command.Item>
        ))}
      </Command.Group>
      <Command.Group className={`mt-2 ${GROUP}`} heading="Set priority">
        {Object.entries(PRIORITY_LABELS).map(([value, label]) => (
          <Command.Item
            key={value}
            className={ITEM}
            onSelect={() => void patchIssue(issue.id, { priority: value })}
          >
            Priority → {label}
          </Command.Item>
        ))}
      </Command.Group>
      <Command.Group className={`mt-2 ${GROUP}`} heading="Assign">
        <Command.Item
          className={ITEM}
          onSelect={() => void patchIssue(issue.id, { assigneeId: null })}
        >
          Unassigned
        </Command.Item>
        {members.map((m) => (
          <Command.Item
            key={m.id}
            className={ITEM}
            onSelect={() => void patchIssue(issue.id, { assigneeId: m.id })}
          >
            {m.name ?? m.email}
          </Command.Item>
        ))}
      </Command.Group>
      <Command.Group className={`mt-2 ${GROUP}`} heading="More">
        <Command.Item className={ITEM} onSelect={() => setPage("label")}>
          Labels…
        </Command.Item>
        <Command.Item className={ITEM} onSelect={() => setPage("estimate")}>
          Estimate…
        </Command.Item>
        <Command.Item className={ITEM} onSelect={() => setPage("project")}>
          Project…
        </Command.Item>
        <Command.Item className={ITEM} onSelect={() => setPage("cycle")}>
          Cycle…
        </Command.Item>
        <Command.Item className={ITEM} onSelect={() => setPage("due")}>
          Due date…
        </Command.Item>
        <Command.Item
          className={ITEM}
          onSelect={() => void copy(key, "issue ID")}
        >
          Copy issue ID
        </Command.Item>
        <Command.Item
          className={ITEM}
          onSelect={() =>
            void copy(branchName(key, issue.title), "branch name")
          }
        >
          Copy branch name
        </Command.Item>
        <Command.Item
          className={ITEM}
          onSelect={() =>
            void copy(
              `${window.location.origin}${base}/issues/${issue.number}`,
              "link",
            )
          }
        >
          Copy link
        </Command.Item>
        <Command.Item className={ITEM} onSelect={() => void favorite()}>
          Favorite / unfavorite
        </Command.Item>
        <Command.Item
          className={ITEM}
          onSelect={() => void toggleSubscription()}
        >
          Subscribe / unsubscribe
        </Command.Item>
        <Command.Item
          className={ITEM}
          onSelect={() => go(`${base}/issues/${issue.number}`)}
        >
          Open issue
        </Command.Item>
        <Command.Item className={ITEM} onSelect={onBack}>
          ← Back
        </Command.Item>
      </Command.Group>
    </>
  );
}
