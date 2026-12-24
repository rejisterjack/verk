import { estimatePoints } from "./estimate-points";

type Work = {
  status: string;
  estimate?: string | null;
  archivedAt?: Date | null;
  triageAt?: Date | null;
  count?: number;
};

export type ScopeTotals = {
  total: number;
  done: number;
  started: number;
  points: number;
  completedPoints: number;
  startedPoints: number;
};

export function emptyScope(): ScopeTotals {
  return { total: 0, done: 0, started: 0, points: 0, completedPoints: 0, startedPoints: 0 };
}

export function includeWork(scope: ScopeTotals, row: Work) {
  if (row.archivedAt || row.triageAt || row.status === "CANCELLED") return;
  const count = row.count ?? 1;
  const points = count * estimatePoints(row.estimate);
  scope.total += count;
  scope.points += points;
  if (row.status === "DONE") {
    scope.done += count;
    scope.completedPoints += points;
  } else if (row.status === "IN_PROGRESS") {
    scope.started += count;
    scope.startedPoints += points;
  }
}

// Keep the fraction for projects and the two-decimal percentage for milestones.
export function progressOf(scope: ScopeTotals) {
  const fraction = scope.points
    ? (scope.completedPoints + scope.startedPoints / 4) / scope.points
    : scope.total ? (scope.done + scope.started / 4) / scope.total : 0;
  const progress = fraction === 1 && scope.done < scope.total ? 0.999 : fraction;
  const percent = Math.round(progress * 10000) / 100;
  return { ...scope, progress, percent };
}

export function measureWork(rows: Work[]) {
  const scope = emptyScope();
  for (const row of rows) includeWork(scope, row);
  return progressOf(scope);
}
