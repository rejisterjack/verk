import { createHash } from "node:crypto";

/** JSON with its keys in a fixed order, so equal values always read the same. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, sortKeys(item)]),
    );
  }

  return value;
}

/**
 * A short, stable fingerprint of a value. It answers one question, twice over:
 * is this the same request as before (idempotency), and are these the same
 * rows at the same revisions (a dry run's preview).
 */
export function fingerprint(value: unknown): string {
  return createHash("sha256").update(canonicalJson(value)).digest("base64url");
}
