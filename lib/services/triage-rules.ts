import type { IssueStatus, Priority } from "@/lib/generated/prisma/client";

import { z } from "zod";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";

const ruleSchema = z
  .object({
    titleContains: z.string().max(120).optional().default(""),
    priority: z
      .enum(["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"])
      .nullable()
      .optional(),
    labelId: z.string().cuid().nullable().optional(),
    setAssigneeId: z.string().cuid().nullable().optional(),
    setStatus: z
      .enum(["BACKLOG", "TODO", "IN_PROGRESS", "DONE", "CANCELLED"])
      .nullable()
      .optional(),
    addLabelId: z.string().cuid().nullable().optional(),
  })
  .refine(
    (rule) =>
      Boolean(rule.titleContains?.trim()) ||
      Boolean(rule.priority) ||
      Boolean(rule.labelId),
    { message: "Add a title, priority, or label to match" },
  );

export async function listTriageRules(teamId: string) {
  return prisma.triageRule.findMany({
    where: { teamId },
    orderBy: [{ position: "asc" }, { createdAt: "asc" },{id:"asc"}],
    include: {
      label: { select: { id: true, name: true } },
      addLabel: { select: { id: true, name: true } },
      setAssignee: { select: { id: true, name: true, email: true } },
    },
  });
}

export async function createTriageRule(teamId: string, input: unknown) {
  const data = ruleSchema.parse(input);
  if (!data.setAssigneeId && !data.addLabelId && !data.setStatus)
    throw new AuthError("Choose an action for this rule","BAD_REQUEST",400);
  await validateRouting(teamId,data);
  return prisma.$transaction(async tx=>{
  await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
  const last = await tx.triageRule.aggregate({
    where: { teamId },
    _max: { position: true },
  });

  return tx.triageRule.create({
    data: {
      teamId,
      position: (last._max.position ?? 0) + 1,
      titleContains: data.titleContains.trim(),
      priority: data.priority ?? null,
      labelId: data.labelId ?? null,
      setAssigneeId: data.setAssigneeId ?? null,
      setStatus: data.setStatus ?? null,
      addLabelId: data.addLabelId ?? null,
    },
  });
  });
}

export async function validateRouting(teamId:string,rule:{
  labelId?:string|null;addLabelId?:string|null;setAssigneeId?:string|null;setCycleId?:string|null;
}) {
  const labels = [...new Set([rule.labelId,rule.addLabelId].filter((id): id is string=>!!id))];
  if (labels.length && await prisma.label.count({where:{
    id:{in:labels},isGroup:false,retiredAt:null,
    OR:[{teamId},{teamId:null,workspace:{teams:{some:{id:teamId}}}}],
  }}) !== labels.length) throw new AuthError("Choose an active label for this team","BAD_REQUEST",400);
  if (rule.setAssigneeId && !await prisma.membership.count({
    where:{teamId,userId:rule.setAssigneeId,role:{not:"GUEST"},user:{disabled:false}},
  })) throw new AuthError("Choose an active member of this team","BAD_REQUEST",400);
  if (rule.setCycleId && !await prisma.cycle.count({
    where:{teamId,id:rule.setCycleId,archivedAt:null,completedAt:null},
  })) throw new AuthError("Choose an open cycle on this team","BAD_REQUEST",400);
}

export async function moveTriageRule(teamId:string,ruleId:string,direction:"up"|"down") {
  return prisma.$transaction(async tx=>{
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
    const rows = await tx.triageRule.findMany({
      where:{teamId},orderBy:[{position:"asc"},{createdAt:"asc"},{id:"asc"}],select:{id:true,position:true},
    });
    const index=rows.findIndex(r=>r.id===ruleId);
    if (index<0) throw new AuthError("Rule not found","NOT_FOUND",404);
    const next = index+(direction==="up"?-1:1);
    if (next<0 || next>=rows.length) return;
    const moved=rows.splice(index,1)[0]!;
    rows.splice(next,0,moved);
    for (const [i,row] of rows.entries()) if (row.position!==i+1)
      await tx.triageRule.update({where:{id:row.id},data:{position:i+1}});
  });
}

export async function deleteTriageRule(teamId: string, ruleId: string) {
  const rule = await prisma.triageRule.findFirst({
    where: { id: ruleId, teamId },
  });

  if (!rule) throw new AuthError("Rule not found", "NOT_FOUND", 404);
  await prisma.triageRule.delete({ where: { id: ruleId } });
}

export async function matchTriageRule(
  teamId: string,
  issue: { title: string; priority: Priority; labelIds: string[] },
) {
  const rules = await prisma.triageRule.findMany({
    where: { teamId, team: { triageEnabled: true } },
    orderBy: [{ position: "asc" }, { createdAt: "asc" },{id:"asc"}],
  });
  const active = new Set((await prisma.membership.findMany({
    where:{teamId,userId:{in:rules.flatMap(r=>r.setAssigneeId?[r.setAssigneeId]:[])},role:{not:"GUEST"},user:{disabled:false}},
    select:{userId:true},
  })).map(m=>m.userId));
  const title = issue.title.toLowerCase();

  return (
    rules.find((rule) => {
      if (rule.setAssigneeId && !active.has(rule.setAssigneeId)) return false;
      if (
        rule.titleContains &&
        !title.includes(rule.titleContains.toLowerCase())
      ) {
        return false;
      }
      if (rule.priority && rule.priority !== issue.priority) return false;
      if (rule.labelId && !issue.labelIds.includes(rule.labelId)) return false;

      return true;
    }) ?? null
  );
}

export function applyMatchedRule(
  rule: {
    setAssigneeId: string | null;
    setStatus: IssueStatus | null;
    addLabelId: string | null;
  },
  issue: {
    assigneeId?: string | null;
    status?: IssueStatus;
    labelIds?: string[];
  },
) {
  const labelIds = [...(issue.labelIds ?? [])];

  if (rule.addLabelId && !labelIds.includes(rule.addLabelId)) {
    labelIds.push(rule.addLabelId);
  }

  return {
    assigneeId: rule.setAssigneeId ?? issue.assigneeId ?? null,
    status: rule.setStatus ?? issue.status,
    labelIds,
  };
}
