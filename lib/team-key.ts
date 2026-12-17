/**
 * Issue keys: the `ENG` in `ENG-12`. Pure and client-safe; the database side (uniqueness per
 * workspace, aliases after a rename) lives in `lib/services/team-keys.ts`.
 *
 * A team's key is stored (`Team.key`) and editable. Rows that predate the column are given one
 * by the backfill migration, so `resolveTeamKey` only falls back to deriving it from the slug
 * for a team object that was selected without the column.
 */

/** 1 to 7 upper-case letters or digits, starting with a letter. */
export const TEAM_KEY_PATTERN = /^[A-Z][A-Z0-9]{0,6}$/;

export const TEAM_KEY_MAX_LENGTH = 7;

export function normalizeTeamKey(raw: string): string {
  return raw.trim().toUpperCase();
}

export function isValidTeamKey(key: string): boolean {
  return TEAM_KEY_PATTERN.test(key);
}

/**
 * The key a team gets when it is created: the first three letters and digits of the slug,
 * upper-cased — `acme-engineering` → `ACM`, `qa-team` → `QAT`. Separators are skipped rather
 * than kept (the raw first three characters of `qa-team` gave `QA--1`). A slug with nothing
 * usable falls back to `VRK`.
 */
export function deriveTeamKey(teamSlug: string): string {
  return (
    teamSlug
      .replace(/[^a-zA-Z0-9]/g, "")
      .slice(0, 3)
      .toUpperCase() || "VRK"
  );
}

/** The key to show for a team: its stored key, else the one its slug derives. */
export function resolveTeamKey(team: {
  key?: string | null;
  slug: string;
}): string {
  return team.key || deriveTeamKey(team.slug);
}

/** `ENG-12`; `ENG-TMP` for an issue that has no number yet (created offline). */
export function formatIssueKey(
  teamKey: string,
  number: number | null | undefined,
): string {
  if (number == null) return `${teamKey}-TMP`;

  return `${teamKey}-${number}`;
}

/** A team row as the key parsers need it: its key, and optionally the keys it used to have. */
export type TeamKeyInfo = {
  slug: string;
  key?: string | null;
  keyAliases?: { key: string }[];
};

/**
 * Every prefix that names this team in free text: its key, the keys it had before, and its slug
 * (people write `acme-engineering-12` too). Upper-case keys first, no duplicates.
 */
export function teamKeyNames(team: TeamKeyInfo): string[] {
  return [
    ...new Set(
      [
        resolveTeamKey(team),
        ...(team.keyAliases ?? []).map((a) => a.key),
      ].concat(team.slug),
    ),
  ];
}

/** `ENG-12` for a team row (uses its stored key; a slug-derived one only if it was not selected). */
export function issueKeyFor(
  team: { key?: string | null; slug: string },
  number: number | null | undefined,
): string {
  return formatIssueKey(resolveTeamKey(team), number);
}

/** A regular expression source matching any of `keys` followed by `-<number>`. */
export function issueKeyPattern(keys: readonly string[]): string {
  const escaped = [...new Set(keys.filter(Boolean))].map((key) =>
    key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );

  return `(?:${escaped.join("|")})-(\\d+)`;
}
