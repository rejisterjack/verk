"use client";

import { useState } from "react";

type PageOption = { id: string; title: string; depth: number };

/**
 * Page organization tools: move the page under another parent (or to the space root)
 * and nudge its order among siblings. Talks to the page PATCH route.
 */
export function KnowledgePageTools({
  workspaceId,
  pageId,
  currentParentId,
  pages,
  labels = {
    organize: "Organize",
    moveUnder: "Move page under",
    spaceRoot: "Space root",
    moveToTop: "Move to top",
    couldNotMove: "Could not move the page",
  },
}: {
  workspaceId: string;
  pageId: string;
  currentParentId: string | null;
  pages: PageOption[];
  labels?: {
    organize: string;
    moveUnder: string;
    spaceRoot: string;
    moveToTop: string;
    couldNotMove: string;
  };
}) {
  const base = `/api/workspaces/${workspaceId}/knowledge/pages/${pageId}`;
  const [message, setMessage] = useState("");

  async function move(next: { parentId?: string | null; position?: number }) {
    setMessage("");
    const res = await fetch(base, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(next),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };

    if (!res.ok) {
      setMessage(json.error ?? labels.couldNotMove);

      return;
    }
    window.location.reload();
  }

  // A page can't move under itself or its own descendants; the server enforces it too,
  // hiding them here just avoids a pointless error.
  const options = pages.filter((page) => page.id !== pageId);

  return (
    <section className="space-y-2 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
      <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
        {labels.organize}
      </h2>
      <select
        aria-label={labels.moveUnder}
        className="h-8 w-full rounded-md border border-separator bg-background px-2 text-[12px] text-foreground"
        value={currentParentId ?? ""}
        onChange={(event) =>
          void move({ parentId: event.target.value || null, position: 999 })
        }
      >
        <option value="">{labels.spaceRoot}</option>
        {options.map((page) => (
          <option key={page.id} value={page.id}>
            {" ".repeat(page.depth * 2)}
            {page.title}
          </option>
        ))}
      </select>
      <div className="flex items-center gap-2">
        <button
          className="h-7 rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground hover:bg-default"
          type="button"
          onClick={() => void move({ position: 0 })}
        >
          {labels.moveToTop}
        </button>
      </div>
      {message ? (
        <p className="text-[12px] text-danger" role="alert">
          {message}
        </p>
      ) : null}
    </section>
  );
}
