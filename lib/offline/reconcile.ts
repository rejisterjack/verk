/**
 * Pure helpers for reconciling the local issue cache with server truth
 * (unit-testable without IndexedDB).
 */

export type ReconcileServerIssue = { id: string; number: number | null };
export type ReconcileLocalRow = {
  id: string;
  number: number | null;
  syncStatus?: string;
};

/**
 * After a database reseed the server keeps the same issue numbers but issues new ids,
 * so the cache ends up with stale rows that win by-number dedupe and whose ids 404 on
 * write. A row is stale when the server claims its number under a different id — but
 * never touch rows with queued offline work (pending/conflict) or unsynced local creates.
 */
export function staleLocalRowIds(
  serverIssues: ReconcileServerIssue[],
  localRows: ReconcileLocalRow[],
): Set<string> {
  const serverIdByNumber = new Map<number, string>();

  for (const issue of serverIssues) {
    if (issue.number != null) serverIdByNumber.set(issue.number, issue.id);
  }

  const stale = new Set<string>();

  for (const row of localRows) {
    if (row.number == null) continue;
    if (row.syncStatus && row.syncStatus !== "synced") continue;
    const serverId = serverIdByNumber.get(row.number);

    if (serverId != null && serverId !== row.id) stale.add(row.id);
  }

  return stale;
}
