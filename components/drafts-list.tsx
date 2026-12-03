"use client";

import type { DraftFields } from "@/lib/drafts";

import { Button } from "@heroui/react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { deleteDraftAction, publishDraftAction } from "@/lib/actions/drafts";

type DraftRow = {
  id: string;
  title: string;
  fields: DraftFields;
  updatedAt: string;
};

export function DraftsList({
  teamSlug,
  drafts,
}: {
  teamSlug: string;
  drafts: DraftRow[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function publish(id: string) {
    setError(null);
    startTransition(async () => {
      const result = await publishDraftAction(teamSlug, id);

      if ("error" in result) {
        setError(result.error ?? "Could not publish the draft");

        return;
      }
      router.push(`/t/${teamSlug}/issues/${result.number}`);
    });
  }

  function remove(id: string) {
    if (!window.confirm("Delete this draft?")) return;
    setError(null);
    startTransition(async () => {
      const result = await deleteDraftAction(teamSlug, id);

      if ("error" in result) setError(result.error ?? "Could not delete");
      else router.refresh();
    });
  }

  if (!drafts.length) {
    return (
      <p className="px-4 py-8 text-[13px] text-muted">
        No drafts. Open New issue and choose Save draft to keep one for later.
      </p>
    );
  }

  return (
    <div>
      {error ? <p className="px-4 pt-3 text-sm text-danger">{error}</p> : null}
      <ul className="divide-y divide-separator">
        {drafts.map((draft) => (
          <li
            key={draft.id}
            className="flex items-center gap-3 px-4 py-2.5 text-[13px]"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{draft.title}</p>
              <p className="truncate text-[12px] text-muted">
                Saved {draft.updatedAt.slice(0, 16).replace("T", " ")}
                {draft.fields.description
                  ? ` · ${draft.fields.description.replace(/\s+/g, " ").slice(0, 80)}`
                  : ""}
              </p>
            </div>
            <Button
              className="h-7 px-2 text-[12px]"
              isDisabled={pending}
              size="sm"
              variant="outline"
              onPress={() =>
                window.dispatchEvent(
                  new CustomEvent("verk:resume-draft", {
                    detail: { id: draft.id, fields: draft.fields },
                  }),
                )
              }
            >
              Resume
            </Button>
            <Button
              className="h-7 px-2 text-[12px]"
              isDisabled={pending}
              size="sm"
              variant="outline"
              onPress={() => publish(draft.id)}
            >
              Create issue
            </Button>
            <Button
              className="h-7 px-2 text-[12px] text-danger"
              isDisabled={pending}
              size="sm"
              variant="outline"
              onPress={() => remove(draft.id)}
            >
              Delete
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
