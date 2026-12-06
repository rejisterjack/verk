import type { KnowledgeCapability } from "@/lib/generated/prisma/client";

/**
 * Knowledge capabilities in ascending order: VIEW < COMMENT < EDIT < MANAGE.
 * Every surface (UI, REST, GraphQL, MCP, search, exports, background jobs) compares
 * capabilities through these helpers so the ordering lives in exactly one place.
 */

const RANK: Record<KnowledgeCapability, number> = {
  VIEW: 1,
  COMMENT: 2,
  EDIT: 3,
  MANAGE: 4,
};

/** Every capability, ascending. Useful for matrices in tests and admin UIs. */
export const KNOWLEDGE_CAPABILITIES: readonly KnowledgeCapability[] = [
  "VIEW",
  "COMMENT",
  "EDIT",
  "MANAGE",
];

export function capabilityRank(capability: KnowledgeCapability): number {
  return RANK[capability];
}

export function capabilityAtLeast(
  has: KnowledgeCapability,
  needs: KnowledgeCapability,
): boolean {
  return RANK[has] >= RANK[needs];
}

export function maxCapability(
  a: KnowledgeCapability | null,
  b: KnowledgeCapability | null,
): KnowledgeCapability | null {
  if (!a) return b;
  if (!b) return a;

  return RANK[a] >= RANK[b] ? a : b;
}

export function minCapability(
  a: KnowledgeCapability | null,
  b: KnowledgeCapability | null,
): KnowledgeCapability | null {
  if (!a) return b;
  if (!b) return a;

  return RANK[a] <= RANK[b] ? a : b;
}

const CAPABILITY_SET = new Set<string>(KNOWLEDGE_CAPABILITIES);

/** Parses an external value (query param, API body) into a capability, or null. */
export function parseCapability(value: unknown): KnowledgeCapability | null {
  return typeof value === "string" && CAPABILITY_SET.has(value)
    ? (value as KnowledgeCapability)
    : null;
}

export function isCapability(value: unknown): value is KnowledgeCapability {
  return parseCapability(value) !== null;
}

/** Human label for capability pickers and audit summaries. */
export function describeCapability(capability: KnowledgeCapability): string {
  switch (capability) {
    case "VIEW":
      return "Can view";
    case "COMMENT":
      return "Can comment";
    case "EDIT":
      return "Can edit";
    case "MANAGE":
      return "Can manage";
  }
}
