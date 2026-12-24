"use client";
import NextLink from "next/link";
import { useState } from "react";

import { branchName } from "@/lib/github-events";
import { useIssueOrigin } from "./issue-view-context";

export function IssueNavigation({
  teamSlug,
  teamName,
  identifier,
  issueNumber,
  title,
  previous,
  next,
  project,
}: {
  teamSlug: string;
  teamName: string;
  identifier: string;
  issueNumber: number;
  title: string;
  previous: number | null;
  next: number | null;
  project: { name: string; id: string } | null;
}) {
  const base = "/t/" + teamSlug;
  const view=useIssueOrigin(teamSlug,issueNumber);
  const [feedback, setFeedback] = useState("");

  async function copy(value: string) {
    const url = window.location.origin + window.location.pathname;
    const choices: Record<string, string> = {
      Identifier: identifier,
      URL: url,
      Branch: branchName(identifier, title),
      Markdown: "[" + identifier + "](" + url + ")",
    };

    if (!choices[value]) return;
    try {
      await navigator.clipboard.writeText(choices[value]);
      setFeedback(value + " copied");
    } catch {
      setFeedback("Clipboard unavailable");
    }
  }

  return (
    <nav
      aria-label="Issue navigation"
      className="flex flex-wrap items-center gap-2 border-b border-separator px-4 py-2 text-xs text-muted"
    >
      {view && <NextLink className="rounded-md px-2 py-1 hover:bg-default hover:text-foreground" href={view.href}>Back to view ({view.position} of {view.count})</NextLink>}
      <NextLink
        className="max-w-36 truncate hover:text-foreground"
        href={base + "/issues"}
      >
        {teamName}
      </NextLink>
      {project && (
        <>
          <span>/</span>
          <NextLink
            className="max-w-40 truncate hover:text-foreground"
            href={base + "/projects/" + project.id}
          >
            {project.name}
          </NextLink>
        </>
      )}
      <span>/</span>
      <span aria-current="page" className="text-foreground">
        {identifier}
      </span>
      <span className="ml-auto" role="status">
        {feedback}
      </span>
      <select
        aria-label="Copy issue reference"
        className="rounded-md border border-separator bg-surface px-2 py-1"
        value=""
        onChange={(e) => void copy(e.target.value)}
      >
        <option disabled value="">
          Copy…
        </option>
        <option value="Identifier">Identifier</option>
        <option value="URL">Issue URL</option>
        <option value="Branch">Branch name</option>
        <option value="Markdown">Markdown link</option>
      </select>
      {([
        ["Previous", view ? view.previous : previous],
        ["Next", view ? view.next : next],
      ] as const).map(([label, number]) =>
        number ? (
          <NextLink
            key={label}
            className="rounded-md px-2 py-1 hover:bg-default hover:text-foreground"
            href={base + "/issues/" + number}
            onNavigate={()=>view?.select(number)}
          >
            {label}
          </NextLink>
        ) : (
          <span key={label} aria-disabled className="px-2 py-1 opacity-50">
            {label}
          </span>
        ),
      )}
    </nav>
  );
}
