export function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
}

/**
 * The short prefix of an issue key: the first three letters and digits of the team slug,
 * upper-cased — `acme-engineering` → `ACM`, `qa-team` → `QAT`. Separators are skipped
 * rather than kept: taking the raw first three characters produced keys like `QA--1`
 * whenever a slug began with a short word. A slug with nothing usable falls back to `VRK`.
 */
export function teamKeyPrefix(teamSlug: string): string {
  return (
    teamSlug
      .replace(/[^a-zA-Z0-9]/g, "")
      .slice(0, 3)
      .toUpperCase() || "VRK"
  );
}

export function issueKey(
  teamSlug: string,
  number: number | null | undefined,
): string {
  const prefix = teamKeyPrefix(teamSlug);

  if (number == null) return `${prefix}-TMP`;

  return `${prefix}-${number}`;
}

export function isDemoMode(): boolean {
  return process.env.DEMO_MODE === "true";
}

export async function sha256(value: string): Promise<string> {
  const data = new TextEncoder().encode(value);
  const hash = await crypto.subtle.digest("SHA-256", data);

  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function randomToken(bytes = 32): string {
  const arr = new Uint8Array(bytes);

  crypto.getRandomValues(arr);

  return Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("");
}
