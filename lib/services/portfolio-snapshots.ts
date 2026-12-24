import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";

type Snapshot = { id: string; name: string; status: string };
function snapshot(data: Prisma.JsonValue) {
  const result = new Map<string, Snapshot>();
  if (Array.isArray(data)) {
    for (const item of data) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const {id, name, status} = item;
      if (typeof id === "string" && typeof name === "string" && typeof status === "string")
        result.set(id, {id, name, status});
    }
  }
  return result;
}

export async function initiativeDiff(
  row: { initiativeId: string; id: string; createdAt: Date; projectSnapshot: Prisma.JsonValue; isDiffHidden: boolean },
  scope: Prisma.ProjectWhereInput,
) {
  if (row.isDiffHidden || !row.projectSnapshot) return null;
  const previous = await prisma.initiativeUpdate.findFirst({
    where: {
      initiativeId: row.initiativeId, archivedAt: null,
      OR: [{createdAt: {lt: row.createdAt}}, {createdAt: row.createdAt, id: {lt: row.id}}],
    },
    orderBy: [{createdAt:"desc"},{id:"desc"}],
    select: { projectSnapshot: true, isDiffHidden: true },
  });
  const before = snapshot(previous?.isDiffHidden ? null : previous?.projectSnapshot ?? null);
  const after = snapshot(row.projectSnapshot);
  const visible = await prisma.project.findMany({
    where: { AND: [scope], id: {in: [...new Set([...before.keys(), ...after.keys()])]} },
    select: { id:true }, orderBy: [{name:"asc"},{id:"asc"}],
  });
  const projects = visible.flatMap(({id}) => {
    const prev = before.get(id), next = after.get(id);
    if (prev?.name === next?.name && prev?.status === next?.status) return [];
    return [{id, name: next?.name ?? prev!.name, previousName: prev?.name ?? null,
      from: prev?.status ?? null, to: next?.status ?? null}];
  });
  return {projects};
}

// A snapshot may span private projects. Filter at read time, including after a team unlink.
export async function captureInitiative(tx: Prisma.TransactionClient, initiativeId:string, scope: Prisma.InitiativeWhereInput) {
  const tree = await tx.initiative.findMany({where:scope,select:{id:true,parentId:true}});
  const children = new Map<string, string[]>();
  for (const node of tree) {
    if (!node.parentId) continue;
    const group = children.get(node.parentId) ?? [];
    group.push(node.id);
    children.set(node.parentId, group);
  }
  const ids = new Set([initiativeId]);
  for (const id of ids) for (const child of children.get(id) ?? []) ids.add(child);
  const linked = {in:[...ids]};
  const projects = await tx.project.findMany({
    where: {archivedAt:null, OR:[{initiativeId:linked},{initiativeLinks:{some:{initiativeId:linked}}}]},
    select:{id:true,name:true,status:true,customStatus:{select:{name:true}}},
    orderBy:{id:"asc"},
  });
  return projects.map(({id,name,status,customStatus}) => ({id,name,status:customStatus?.name ?? status}));
}
