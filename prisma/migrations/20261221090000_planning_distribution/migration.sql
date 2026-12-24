ALTER TABLE "PlanningSubscription" ADD COLUMN "followedAt" TIMESTAMP(3);
UPDATE "PlanningSubscription" SET "followedAt" = "createdAt" WHERE "following";

ALTER TABLE "Notification"
  ADD COLUMN "planningSubscriptionId" TEXT REFERENCES "PlanningSubscription"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD COLUMN "projectUpdateId" TEXT REFERENCES "ProjectUpdate"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD COLUMN "initiativeUpdateId" TEXT REFERENCES "InitiativeUpdate"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE INDEX "Notification_planningSubscriptionId_createdAt_idx" ON "Notification"("planningSubscriptionId","createdAt");
CREATE INDEX "Notification_projectUpdateId_idx" ON "Notification"("projectUpdateId");
CREATE INDEX "Notification_initiativeUpdateId_idx" ON "Notification"("initiativeUpdateId");

-- Attach prior notices only to the same user's original subscription.
UPDATE "Notification" n SET "planningSubscriptionId" = s.id
FROM "PlanningSubscription" s
WHERE n."teamId"=s."teamId" AND n."userId"=s."userId" AND
(n."planningPath" = '/projects/' || s."projectId" || '#updates'
 OR n."planningPath" = '/initiatives/' || s."initiativeId" || '/updates');
UPDATE "Notification" n SET "projectUpdateId" = u.id
FROM "DomainEvent" e JOIN "ProjectUpdate" u ON u.id=e."resourceId"
WHERE e.type='projectUpdate.created' AND n."planningEventKey"=e.id || ':' || n."userId";
UPDATE "Notification" n SET "initiativeUpdateId" = u.id
FROM "DomainEvent" e JOIN "InitiativeUpdate" u ON u.id=e."resourceId"
WHERE e.type='initiativeUpdate.created' AND n."planningEventKey"=e.id || ':' || n."userId";
