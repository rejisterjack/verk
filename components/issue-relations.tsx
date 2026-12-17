"use client";

import type { Key } from "@heroui/react";

import { Button, Input, Label, TextField } from "@heroui/react";
import { useEffect, useState } from "react";

import { SelectField } from "@/components/ui/select-field";
import { useTeamKey } from "@/components/team-key-provider";

type Rel = {
  id: string;
  type: string;
  fromIssue: { id: string; number: number; title: string; status?: string };
  toIssue: { id: string; number: number; title: string; status?: string };
};

const RELATION_LABELS: Record<string, string> = {
  BLOCKS: "Blocks",
  BLOCKED_BY: "Blocked by",
  RELATED: "Related",
  PARENT: "Parent",
  CHILD: "Child",
  DUPLICATE: "Duplicate of",
  DUPLICATED_BY: "Duplicated by",
};

export function IssueRelations({
  teamId,
  teamSlug,
  issueId,
}: {
  teamId: string;
  teamSlug: string;
  issueId: string;
}) {
  const teamKey = useTeamKey(teamSlug);
  const [relations, setRelations] = useState<Rel[]>([]);
  const [type, setType] = useState<Key>("RELATED");
  const [targetNumber, setTargetNumber] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function load() {
    const res = await fetch(
      `/api/teams/${teamId}/issues/${issueId}/relations`,
      { credentials: "same-origin" },
    );

    if (!res.ok) return;
    const data = await res.json();

    setRelations(data.relations ?? []);
  }

  useEffect(() => {
    void load();
  }, [teamId, issueId]);

  async function add() {
    setError(null);
    const num = Number(targetNumber);

    if (!Number.isFinite(num)) {
      setError("Enter a valid issue number");

      return;
    }
    let match: {
      id: string;
      number: number;
      title: string;
      status?: string;
    } | null = null;

    if (navigator.onLine) {
      const lookup = await fetch(
        `/api/teams/${teamId}/issues?number=${num}&take=1`,
        { credentials: "same-origin" },
      );
      const body = await lookup.json();

      match =
        (body.issues ?? []).find(
          (issue: { number: number }) => issue.number === num,
        ) ?? null;
    } else {
      const { getLocalIssue } = await import("@/lib/offline/issue-repository");
      const local = await getLocalIssue(teamId, num);

      if (local?.number != null) {
        match = {
          id: local.id,
          number: local.number,
          title: local.title,
          status: local.status,
        };
      }
    }

    if (!match) {
      setError("No issue with that number");

      return;
    }

    const relationType = String(type);
    const { queueRelationState } =
      await import("@/lib/offline/resource-repository");
    const queued = await queueRelationState({
      teamId,
      issueId,
      action: "add",
      type: relationType,
      toIssueId: match.id,
    });

    if (!queued) {
      const res = await fetch(
        `/api/teams/${teamId}/issues/${issueId}/relations`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ toIssueId: match.id, type: relationType }),
        },
      );

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));

        setError(err.error ?? "Failed to add relation");

        return;
      }
      await load();
    } else {
      setRelations((current) => [
        ...current,
        {
          id: `pending-${Date.now()}`,
          type: relationType,
          fromIssue: { id: issueId, number: 0, title: "" },
          toIssue: match,
        },
      ]);
    }
    setTargetNumber("");
  }

  async function remove(relation: Rel) {
    const other =
      relation.fromIssue.id === issueId ? relation.toIssue : relation.fromIssue;
    const { queueRelationState } =
      await import("@/lib/offline/resource-repository");
    const queued = await queueRelationState({
      teamId,
      issueId,
      action: "remove",
      type: relation.type,
      toIssueId: other.id,
      relationId: relation.id,
    });

    if (!queued) {
      await fetch(
        `/api/teams/${teamId}/issues/${issueId}/relations/${relation.id}`,
        { method: "DELETE", credentials: "same-origin" },
      );
      await load();
    } else {
      setRelations((current) =>
        current.filter((item) => item.id !== relation.id),
      );
    }
  }

  // Parent and sub-issues have their own panel (IssueSubIssues). Only show the other kinds here.
  const visible = relations.filter((relation) => relation.type !== "CHILD");

  return (
    <section className="mt-6 space-y-4 border-t border-separator pt-5">
      <div>
        <h2 className="text-[13px] font-semibold text-foreground">Relations</h2>
        <ul className="mt-2.5 space-y-2 text-[13px]">
          {visible.map((r) => {
            const other = r.fromIssue.id === issueId ? r.toIssue : r.fromIssue;

            return (
              <li
                key={r.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-separator px-3 py-2"
              >
                <span>
                  <span className="text-[12px] text-muted">
                    {RELATION_LABELS[r.type] ?? r.type}
                  </span>{" "}
                  <a
                    className="text-accent hover:underline"
                    href={`/t/${teamSlug}/issues/${other.number}`}
                  >
                    {teamKey}-{other.number} {other.title}
                  </a>
                </span>
                <Button
                  className="h-7 px-2 text-[12px]"
                  size="sm"
                  variant="ghost"
                  onPress={() => remove(r)}
                >
                  Remove
                </Button>
              </li>
            );
          })}
          {visible.length === 0 ? (
            <li className="text-[12px] text-muted">No relations yet.</li>
          ) : null}
        </ul>
        <div className="mt-3 grid grid-cols-1 items-end gap-2 sm:grid-cols-[minmax(9rem,12rem)_6rem_auto]">
          <SelectField
            fullWidth
            label="Relation"
            name="relationType"
            options={[
              { id: "RELATED", label: "Related" },
              { id: "BLOCKS", label: "Blocks" },
              { id: "BLOCKED_BY", label: "Blocked by" },
              { id: "PARENT", label: "Parent" },
              { id: "CHILD", label: "Child" },
              { id: "DUPLICATE", label: "Duplicate of" },
              { id: "DUPLICATED_BY", label: "Duplicated by" },
            ]}
            size="sm"
            value={type}
            onChange={(key) => setType(key ?? "RELATED")}
          />
          <TextField
            fullWidth
            name="targetNumber"
            value={targetNumber}
            onChange={setTargetNumber}
          >
            <Label className="!text-[12px] !font-medium !text-muted">
              Issue #
            </Label>
            <Input
              className="!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none"
              placeholder="42"
            />
          </TextField>
          <Button
            className="h-7 px-2.5 text-[12px] font-medium"
            size="sm"
            type="button"
            variant="secondary"
            onPress={() => void add()}
          >
            Add
          </Button>
        </div>
        {error ? <p className="mt-1 text-xs text-danger">{error}</p> : null}
      </div>
    </section>
  );
}
