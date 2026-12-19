import { parseIdentifier } from "@/lib/linear-urls";
import { teamKeyNames } from "@/lib/team-key";

/**
 * The number an imported issue keeps, or `null` when it must take a new one. A source
 * identifier (`ENG-123`) keeps its number only when its key is one of the team's keys, current
 * or former: another team's `DES-3` says nothing about this team's numbering (ADR 0022).
 */
export function preservedNumber(
  identifier: string | null | undefined,
  teamKeys: readonly string[],
): number | null {
  const parsed = identifier ? parseIdentifier(identifier) : null;

  if (!parsed || !teamKeys.includes(parsed.key)) return null;

  return parsed.number;
}

/**
 * Every key an identifier may carry for this team — its current key, its former ones and its
 * slug — upper-cased, ready to compare with the key part of an identifier. Empty when the team
 * row was not selected with its slug.
 */
export function teamIdentifiers(
  team:
    | {
        key?: string | null;
        slug?: string | null;
        keyAliases?: { key: string }[];
      }
    | null
    | undefined,
): string[] {
  if (!team?.slug) return [];

  return teamKeyNames({
    key: team.key ?? null,
    slug: team.slug,
    keyAliases: team.keyAliases ?? [],
  }).map((name) => name.toUpperCase());
}
