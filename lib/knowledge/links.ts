import type { DocumentLinkKind } from "@/lib/generated/prisma/client";

/**
 * Validation for DocumentLink rows: a link has a kind and exactly one target. The
 * database enforces "at least one target" with a check constraint; this module owns the
 * stricter kind-matches-target rule so every write path (services, REST, MCP, import)
 * produces the same rows.
 */

export type DocumentLinkTargetField =
  "projectId" | "initiativeId" | "issueId" | "milestoneId";

/** Which target column each link kind uses. PHASE gains its column in the phases stage. */
export const LINK_KIND_TARGET: Partial<
  Record<DocumentLinkKind, DocumentLinkTargetField>
> = {
  PROJECT: "projectId",
  INITIATIVE: "initiativeId",
  ISSUE: "issueId",
  MILESTONE: "milestoneId",
};

export type DocumentLinkInput = {
  kind: DocumentLinkKind;
  projectId?: string | null;
  initiativeId?: string | null;
  issueId?: string | null;
  milestoneId?: string | null;
};

export type LinkValidation =
  | { ok: true; kind: DocumentLinkKind; target: DocumentLinkTargetField }
  | { ok: false; error: string };

const FIELDS: DocumentLinkTargetField[] = [
  "projectId",
  "initiativeId",
  "issueId",
  "milestoneId",
];

export function validateDocumentLink(input: DocumentLinkInput): LinkValidation {
  const setFields = FIELDS.filter((field) => (input[field] ?? null) !== null);

  if (setFields.length === 0) {
    return { ok: false, error: "A link needs exactly one target" };
  }
  if (setFields.length > 1) {
    return {
      ok: false,
      error: `A link points at exactly one thing, got ${setFields.join(", ")}`,
    };
  }

  const expected = LINK_KIND_TARGET[input.kind];

  if (!expected) {
    return { ok: false, error: `Unknown link kind: ${input.kind}` };
  }
  if (expected !== setFields[0]) {
    return {
      ok: false,
      error: `A ${input.kind} link must set ${expected}, got ${setFields[0]}`,
    };
  }

  return { ok: true, kind: input.kind, target: expected };
}

/** The target id of a link row, whichever column holds it. */
export function documentLinkTargetId(link: {
  projectId: string | null;
  initiativeId: string | null;
  issueId: string | null;
  milestoneId: string | null;
}): string | null {
  return (
    link.projectId ??
    link.initiativeId ??
    link.issueId ??
    link.milestoneId ??
    null
  );
}

/** True when the link can be created against `kind` with a null target (i.e. removed). */
export function isRemovableLinkKind(kind: DocumentLinkKind): boolean {
  return kind in LINK_KIND_TARGET;
}

/**
 * A page's canonical workspace URL, or null when the page has not been migrated
 * into a knowledge space (every pre-existing document was backfilled, so null is
 * a defensive fallback, not an expected state). Shared by the legacy team-docs
 * compat view and the legacy-URL redirect route so the two never drift.
 */
export function canonicalKnowledgePagePath(input: {
  workspaceSlug: string | null | undefined;
  spaceId: string | null | undefined;
  pageId: string;
}): string | null {
  return input.workspaceSlug && input.spaceId
    ? `/w/${input.workspaceSlug}/knowledge/pages/${input.pageId}`
    : null;
}
