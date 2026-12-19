"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

export function PlanningArchiveButton({
  teamId,
  id,
  kind,
  archived,
}: {
  teamId: string;
  id: string;
  kind: "project" | "cycle";
  archived: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  function change() {
    setError("");
    start(async () => {
      try {
        const response = await fetch(
          `/api/teams/${teamId}/${kind}s/${id}/archive`,
          { method: archived ? "DELETE" : "POST" },
        );
        if (!response.ok)
          throw new Error(
            (await response.json()).error ?? "Unable to update archive.",
          );
        router.refresh();
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "Unable to update archive.",
        );
      }
    });
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      {error && (
        <span role="alert" className="text-[12px] text-danger">
          {error}
        </span>
      )}
      <button
        type="button"
        onClick={change}
        disabled={pending}
        className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground hover:bg-default disabled:opacity-50"
      >
        {pending ? "Saving…" : archived ? "Restore" : "Archive"} {kind}
      </button>
    </div>
  );
}
