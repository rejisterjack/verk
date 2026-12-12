"use client";

import { useEffect, useState } from "react";

type Subject = { id: string; label: string; detail?: string };

/** Searchable reviewer picker: emits one hidden `reviewerIds` input per pick. */
export function ReviewerPicker({ workspaceId }: { workspaceId: string }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Subject[]>([]);
  const [picked, setPicked] = useState<Subject[]>([]);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);

      return;
    }
    const timer = setTimeout(async () => {
      const res = await fetch(
        `/api/workspaces/${workspaceId}/knowledge/subjects?q=${encodeURIComponent(query)}`,
      );
      const json = (await res.json().catch(() => ({}))) as {
        users?: Array<{ id: string; label: string; detail?: string }>;
      };

      setResults(json.users ?? []);
    }, 250);

    return () => clearTimeout(timer);
  }, [query, workspaceId]);

  return (
    <div className="flex-1 space-y-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        {picked.map((subject) => (
          <span
            key={subject.id}
            className="inline-flex items-center gap-1 rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-foreground"
          >
            {subject.label}
            <button
              aria-label={`Remove ${subject.label}`}
              className="text-muted hover:text-foreground"
              type="button"
              onClick={() =>
                setPicked((current) =>
                  current.filter((p) => p.id !== subject.id),
                )
              }
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <input
        aria-label="Search reviewers"
        autoComplete="off"
        className="h-8 w-full rounded-md border border-separator bg-background px-2.5 text-[12px] text-foreground"
        placeholder="Search reviewers by name or email…"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {results.length > 0 ? (
        <ul className="max-h-36 divide-y divide-separator overflow-y-auto rounded-md border border-separator bg-background text-[12px]">
          {results
            .filter((r) => !picked.some((p) => p.id === r.id))
            .map((subject) => (
              <li key={subject.id}>
                <button
                  className="flex w-full items-center justify-between gap-2 px-2.5 py-1.5 text-left hover:bg-default/60"
                  type="button"
                  onClick={() => {
                    setPicked((current) => [...current, subject]);
                    setQuery("");
                    setResults([]);
                  }}
                >
                  <span
                    className="truncate font-medium text-foreground"
                    title={subject.label}
                  >
                    {subject.label}
                  </span>
                  <span className="shrink-0 text-muted">{subject.detail}</span>
                </button>
              </li>
            ))}
        </ul>
      ) : null}
      {picked.map((subject) => (
        <input
          key={subject.id}
          name="reviewerIds"
          type="hidden"
          value={subject.id}
        />
      ))}
    </div>
  );
}
