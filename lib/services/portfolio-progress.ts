import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { emptyScope, includeWork, progressOf, type ScopeTotals } from "@/lib/portfolio-progress";

export async function projectScopes(issues: Prisma.IssueWhereInput, projects: Prisma.ProjectWhereInput) {
  const rows = await prisma.issue.groupBy({
    by: ["projectId", "status", "estimate"],
    where: {
      AND: [issues], project: projects, projectId: { not: null },
      archivedAt: null, triageAt: null, status: { not: "CANCELLED" },
    },
    _count: { _all: true },
  });
  const totals = new Map<string, ScopeTotals>();
  for (const row of rows) {
    if (!row.projectId) continue;
    const scope = totals.get(row.projectId) ?? emptyScope();
    includeWork(scope, { ...row, count: row._count._all });
    totals.set(row.projectId, scope);
  }
  return totals;
}

export async function workProgress(issues: Prisma.IssueWhereInput, resource: {projectId: string} | {milestoneId: string}) {
  const groups = await prisma.issue.groupBy({
    by: ["status", "estimate"],
    where: { AND: [issues], ...resource, archivedAt: null, triageAt: null, status: { not: "CANCELLED" } },
    _count: { _all: true },
  });
  const scope = emptyScope();
  for (const row of groups) includeWork(scope, { ...row, count: row._count._all });
  return progressOf(scope);
}
