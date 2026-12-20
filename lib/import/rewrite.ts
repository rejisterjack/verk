import { issueKeyPattern } from "@/lib/team-key";

/**
 * Rewrites Linear issue links in imported text (`https://linear.app/acme/issue/ENG-123/slug`)
 * into this app's own issue URLs, so a description or comment imported from Linear leads to the
 * issue here rather than back to the old workspace. Only identifiers whose key belongs to the
 * team are rewritten: those are the ones that kept their number (ADR 0022).
 */
export function rewriteLinearLinks(
  text: string | null | undefined,
  target: {
    origin: string;
    workspaceSlug: string;
    teamKeys: readonly string[];
  },
): string {
  if (!text) return "";
  if (!target.origin || !target.workspaceSlug || target.teamKeys.length === 0) {
    return text;
  }
  const pattern = new RegExp(
    `https://linear\\.app/[^\\s)"'>]+?/issue/(${issueKeyPattern(target.teamKeys)})(?![\\w-])(?:/[^\\s)"'>]*)?`,
    "g",
  );

  return text.replace(
    pattern,
    (_match, identifier: string) =>
      `${target.origin}/${target.workspaceSlug}/issue/${identifier.toUpperCase()}`,
  );
}

/** The kinds of Linear record a link in imported text can point at. */
export type SourceRecordKind = "issue" | "project" | "document" | "cycle" | "view";

const RECORD_LINK =
  /https:\/\/linear\.app\/[\w.-]+\/(issue|project|document|cycle|view)\/([^\s)"'>?#]+)/g;

/** The id at the end of a Linear slug: `my-project-6d4f…`. */
const ID_TAIL =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Rewrites every Linear record link in imported text that this workspace can prove it holds:
 * an issue by an identifier that kept its number (as `rewriteLinearLinks` does), and a
 * project, document, cycle or view by the id at the end of its slug, through `sourceUrl`.
 *
 * A link is replaced only when the crosswalk resolves it to a record here. Anything else —
 * another workspace's record, a record that was not imported, a third party — is left exactly
 * as it was, so a link is never pointed at a guess and nothing readable is discarded.
 */
export async function rewriteSourceLinks(
  text: string | null | undefined,
  target: {
    origin: string;
    workspaceSlug: string;
    teamKeys: readonly string[];
    /** Where a source record leads now, or null when this workspace does not hold it. */
    sourceUrl: (
      kind: SourceRecordKind,
      sourceId: string,
    ) => Promise<string | null>;
  },
): Promise<string> {
  const out = rewriteLinearLinks(text, target);

  if (!out) return "";
  const wanted = new Map<string, { kind: SourceRecordKind; id: string }>();

  for (const match of out.matchAll(RECORD_LINK)) {
    const id = ID_TAIL.exec(match[2] ?? "")?.[0];

    if (id)
      wanted.set(`${match[1]}:${id.toLowerCase()}`, {
        kind: match[1] as SourceRecordKind,
        id,
      });
  }
  if (!wanted.size) return out;
  const resolved = new Map(
    await Promise.all(
      [...wanted].map(
        async ([key, ref]) => [key, await target.sourceUrl(ref.kind, ref.id)] as const,
      ),
    ),
  );

  return out.replace(RECORD_LINK, (match, kind: string, tail: string) => {
    const id = ID_TAIL.exec(tail)?.[0];

    return (id && resolved.get(`${kind}:${id.toLowerCase()}`)) || match;
  });
}
