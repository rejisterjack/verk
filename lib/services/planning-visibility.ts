import type { Prisma } from "@/lib/generated/prisma/client";
import { onTeam } from "./effective-access";

// Reapply live membership, subscription and project links on every read. A delayed
// delivery or a saved inbox item must never outlive access to its destination.
export function planningVisibility(teamIds: string[]): Prisma.NotificationWhereInput {
  return {
    OR: [
      { planningPath: null },
      ...teamIds.map((teamId): Prisma.NotificationWhereInput => ({
        teamId,
        planningSubscription: {
          teamId,
          membership: { role: { not: "GUEST" }, user: { disabled: false } },
          OR: [
            { project: { ...onTeam(teamId), archivedAt: null } },
            { initiative: { OR: [{teamId}, {workspace: {teams: {some: {id: teamId}}}}] } },
          ],
        },
        OR: [
          { type:"REMINDER", planningSubscription:{intervalWeeks:{not:null}} },
          { type:"SUBSCRIBED", planningSubscription:{following:true}, OR:[
            {projectUpdate:{archivedAt:null}}, {initiativeUpdate:{archivedAt:null}},
          ] },
        ],
      })),
    ],
  };
}
