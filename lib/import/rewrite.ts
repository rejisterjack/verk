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
