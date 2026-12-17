"use client";

import type { ReactNode } from "react";
import type { Components } from "react-markdown";

import NextLink from "next/link";
import { Children } from "react";
import ReactMarkdown from "react-markdown";

import { useTeamKey } from "@/components/team-key-provider";

/**
 * Turns an issue key in running text (`ENG-12`) into a link to that issue, the way Linear's
 * editor does. Only the current team's key is linked: another team's key stays plain text.
 */
function linkIssueKeys(node: ReactNode, teamKey: string, teamSlug: string) {
  if (typeof node !== "string") return node;
  const pattern = new RegExp(`\\b${teamKey}-(\\d+)\\b`, "g");
  const parts: ReactNode[] = [];
  let last = 0;

  for (const match of node.matchAll(pattern)) {
    const at = match.index ?? 0;

    if (at > last) parts.push(node.slice(last, at));
    parts.push(
      <NextLink
        key={`${at}-${match[0]}`}
        className="font-mono text-[0.92em]"
        href={`/t/${teamSlug}/issues/${match[1]}`}
      >
        {match[0]}
      </NextLink>,
    );
    last = at + match[0].length;
  }
  if (!parts.length) return node;
  if (last < node.length) parts.push(node.slice(last));

  return parts;
}

export function MarkdownBody({
  text,
  teamSlug,
}: {
  text: string;
  /** With the team slug, issue keys in the text become links. */
  teamSlug?: string;
}) {
  const teamKey = useTeamKey(teamSlug ?? "");
  // Every element that holds running text gets its issue keys linked.
  const linked = (children: ReactNode) =>
    teamSlug
      ? Children.map(children, (child) =>
          linkIssueKeys(child, teamKey, teamSlug),
        )
      : children;
  const components: Components | undefined = teamSlug
    ? {
        p: ({ children }) => <p>{linked(children)}</p>,
        li: ({ children }) => <li>{linked(children)}</li>,
        strong: ({ children }) => <strong>{linked(children)}</strong>,
        em: ({ children }) => <em>{linked(children)}</em>,
        h1: ({ children }) => <h1>{linked(children)}</h1>,
        h2: ({ children }) => <h2>{linked(children)}</h2>,
        h3: ({ children }) => <h3>{linked(children)}</h3>,
        blockquote: ({ children }) => (
          <blockquote>{linked(children)}</blockquote>
        ),
      }
    : undefined;

  if (!text.trim()) {
    return <p className="text-sm text-muted">No description</p>;
  }

  return (
    <div
      className={[
        "space-y-3 text-sm leading-relaxed text-foreground",
        "[&_h1]:mt-4 [&_h1]:font-display [&_h1]:text-lg [&_h1]:font-semibold [&_h1]:tracking-tight",
        "[&_h2]:mt-4 [&_h2]:font-display [&_h2]:text-base [&_h2]:font-semibold [&_h2]:tracking-tight",
        "[&_h3]:mt-3 [&_h3]:text-sm [&_h3]:font-semibold",
        "[&_p]:leading-relaxed",
        "[&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5",
        "[&_ol]:list-decimal [&_ol]:space-y-1 [&_ol]:pl-5",
        "[&_li]:leading-relaxed",
        "[&_a]:font-medium [&_a]:text-accent [&_a]:underline [&_a]:underline-offset-2",
        "[&_blockquote]:border-l-2 [&_blockquote]:border-accent/50 [&_blockquote]:pl-3 [&_blockquote]:text-muted",
        "[&_code]:rounded [&_code]:border [&_code]:border-separator/70 [&_code]:bg-surface [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-xs",
        "[&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:border [&_pre]:border-separator [&_pre]:bg-surface [&_pre]:p-3 [&_pre]:font-mono [&_pre]:text-xs",
        "[&_pre_code]:border-0 [&_pre_code]:bg-transparent [&_pre_code]:p-0",
        "[&_hr]:border-separator",
      ].join(" ")}
    >
      <ReactMarkdown components={components}>{text}</ReactMarkdown>
    </div>
  );
}
