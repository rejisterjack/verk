-- AlterTable
ALTER TABLE "Team" ADD COLUMN     "cycleStartWeekday" INTEGER,
ADD COLUMN     "cycleStartHour" INTEGER,
ADD COLUMN     "cycleRolloverPolicy" TEXT NOT NULL DEFAULT 'carry',
ADD COLUMN     "cycleCarryCompletedCycles" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "cycleAutoAssignDueDate" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "cycleDefaultAssigneeId" TEXT,
ADD COLUMN     "upcomingCycles" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "Cycle" ADD COLUMN     "pausedAt" TIMESTAMP(3),
ADD COLUMN     "pausedMs" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "exceptionDates" TIMESTAMP(3)[] DEFAULT ARRAY[]::TIMESTAMP(3)[],
ADD COLUMN     "scopeBackfilledAt" TIMESTAMP(3),
ADD COLUMN     "generated" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "CycleScopeEvent" (
    "id" TEXT NOT NULL,
    "cycleId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "issueId" TEXT NOT NULL,
    "issueNumber" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "estimate" TEXT,
    "previousEstimate" TEXT,
    "status" TEXT,
    "assigneeId" TEXT,
    "reason" TEXT,
    "advanceId" TEXT,

    CONSTRAINT "CycleScopeEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CycleRollover" (
    "id" TEXT NOT NULL,
    "sourceCycleId" TEXT NOT NULL,
    "targetCycleId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "policy" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL,
    "carriedIssueIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "droppedIssueIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "closedIssueIds" TEXT[] DEFAULT ARRAY[]::TEXT[],

    CONSTRAINT "CycleRollover_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Cycle_teamId_startDate_idx" ON "Cycle"("teamId", "startDate");

-- CreateIndex
CREATE INDEX "CycleScopeEvent_cycleId_at_idx" ON "CycleScopeEvent"("cycleId", "at");

-- CreateIndex
CREATE INDEX "CycleScopeEvent_issueId_at_idx" ON "CycleScopeEvent"("issueId", "at");

-- CreateIndex
CREATE INDEX "CycleScopeEvent_teamId_idx" ON "CycleScopeEvent"("teamId");

-- CreateIndex
CREATE INDEX "CycleScopeEvent_advanceId_idx" ON "CycleScopeEvent"("advanceId");

-- CreateIndex
CREATE INDEX "CycleRollover_teamId_at_idx" ON "CycleRollover"("teamId", "at");

-- CreateIndex
CREATE INDEX "CycleRollover_targetCycleId_idx" ON "CycleRollover"("targetCycleId");

-- CreateIndex
CREATE UNIQUE INDEX "CycleRollover_sourceCycleId_key" ON "CycleRollover"("sourceCycleId");

-- AddForeignKey
ALTER TABLE "CycleScopeEvent" ADD CONSTRAINT "CycleScopeEvent_cycleId_fkey" FOREIGN KEY ("cycleId") REFERENCES "Cycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CycleScopeEvent" ADD CONSTRAINT "CycleScopeEvent_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CycleRollover" ADD CONSTRAINT "CycleRollover_sourceCycleId_fkey" FOREIGN KEY ("sourceCycleId") REFERENCES "Cycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CycleRollover" ADD CONSTRAINT "CycleRollover_targetCycleId_fkey" FOREIGN KEY ("targetCycleId") REFERENCES "Cycle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CycleRollover" ADD CONSTRAINT "CycleRollover_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One scope event, from the trigger. A cycle or a team being deleted cascades through its
-- issues; there is nothing left to record for and the row would have nothing to point at.
CREATE FUNCTION "writeCycleScopeEvent"(
  p_cycle_id text, p_team_id text, p_issue_id text, p_issue_number int, p_kind text,
  p_at timestamp, p_estimate text, p_previous_estimate text, p_status text,
  p_assignee_id text, p_reason text, p_advance_id text
) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Cycle" WHERE id = p_cycle_id) THEN RETURN; END IF;
  IF NOT EXISTS (SELECT 1 FROM "Team" WHERE id = p_team_id) THEN RETURN; END IF;
  INSERT INTO "CycleScopeEvent"
    (id, "cycleId", "teamId", "issueId", "issueNumber", kind, at, estimate,
     "previousEstimate", status, "assigneeId", reason, "advanceId")
  VALUES (gen_random_uuid()::text, p_cycle_id, p_team_id, p_issue_id, p_issue_number,
    p_kind, p_at, p_estimate, p_previous_estimate, p_status, p_assignee_id, p_reason,
    p_advance_id);
END;
$$;

-- Cover every writer: edits, board moves, bulk edits, automations, team rules, imports and
-- restores record the cycle's scope in the same transaction as the change. The issue is kept
-- as an id and a number so the history outlives it. A rollover names its decision through
-- `verk.cycle_advance_id` so its events carry the id; an import replays its own dates.
CREATE FUNCTION "recordCycleScopeChange"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  now_at timestamp(3) := clock_timestamp() AT TIME ZONE 'UTC';
  advance_id text := nullif(current_setting('verk.cycle_advance_id', true), '');
  override_reason text := nullif(current_setting('verk.cycle_scope_reason', true), '');
  replaying boolean := current_setting('verk.replaying_history', true) = 'on';
  reason text;
  event_at timestamp(3);
  state_at timestamp(3);
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."cycleId" IS NOT NULL THEN
      PERFORM "writeCycleScopeEvent"(OLD."cycleId", OLD."teamId", OLD.id, OLD.number,
        'removed', now_at, OLD.estimate, OLD.estimate, OLD.status, OLD."assigneeId",
        'deleted', advance_id);
    END IF;
    RETURN OLD;
  END IF;

  -- The moment the issue's status began, as the issue records it.
  state_at := CASE NEW.status
    WHEN 'DONE' THEN coalesce(NEW."completedAt", now_at)
    WHEN 'CANCELLED' THEN coalesce(NEW."canceledAt", now_at)
    WHEN 'IN_PROGRESS' THEN coalesce(NEW."startedAt", now_at)
    ELSE now_at END;

  IF TG_OP = 'INSERT' THEN
    IF NEW."cycleId" IS NULL THEN RETURN NEW; END IF;
    IF EXISTS (SELECT 1 FROM "CycleScopeEvent" WHERE "issueId" = NEW.id) THEN
      reason := 'restored';
      event_at := now_at;
    ELSIF NEW."createdAt" < now_at - interval '1 minute' THEN
      reason := 'imported';
      event_at := NEW."createdAt";
    ELSE
      reason := 'created';
      event_at := NEW."createdAt";
    END IF;
    IF advance_id IS NOT NULL THEN reason := 'rollover';
    ELSIF override_reason IS NOT NULL THEN reason := override_reason; END IF;
    PERFORM "writeCycleScopeEvent"(NEW."cycleId", NEW."teamId", NEW.id, NEW.number, 'added',
      event_at, NEW.estimate, NULL, NEW.status, NEW."assigneeId", reason, advance_id);
    IF NEW.status IN ('DONE', 'CANCELLED', 'IN_PROGRESS') THEN
      PERFORM "writeCycleScopeEvent"(NEW."cycleId", NEW."teamId", NEW.id, NEW.number, 'state',
        greatest(state_at, event_at), NEW.estimate, NULL, NEW.status, NEW."assigneeId", reason,
        advance_id);
    END IF;
    RETURN NEW;
  END IF;

  IF replaying THEN
    event_at := coalesce(NEW."updatedAt", now_at);
  ELSE
    event_at := now_at;
  END IF;
  IF advance_id IS NOT NULL THEN
    reason := 'rollover';
  ELSIF override_reason IS NOT NULL THEN
    reason := override_reason;
  ELSIF replaying THEN
    reason := 'imported';
  ELSE
    reason := 'edit';
  END IF;

  IF NEW."cycleId" IS DISTINCT FROM OLD."cycleId" THEN
    IF OLD."cycleId" IS NOT NULL THEN
      PERFORM "writeCycleScopeEvent"(OLD."cycleId", OLD."teamId", OLD.id, OLD.number,
        'removed', event_at, OLD.estimate, OLD.estimate, OLD.status, OLD."assigneeId", reason,
        advance_id);
    END IF;
    IF NEW."cycleId" IS NOT NULL THEN
      PERFORM "writeCycleScopeEvent"(NEW."cycleId", NEW."teamId", NEW.id, NEW.number, 'added',
        event_at, NEW.estimate, NULL, NEW.status, NEW."assigneeId", reason, advance_id);
    END IF;
    RETURN NEW;
  END IF;
  IF NEW."cycleId" IS NULL THEN RETURN NEW; END IF;

  IF NEW."archivedAt" IS DISTINCT FROM OLD."archivedAt" THEN
    IF NEW."archivedAt" IS NOT NULL THEN
      PERFORM "writeCycleScopeEvent"(NEW."cycleId", NEW."teamId", NEW.id, NEW.number,
        'removed', event_at, NEW.estimate, NEW.estimate, NEW.status, NEW."assigneeId",
        'archived', advance_id);
    ELSE
      PERFORM "writeCycleScopeEvent"(NEW."cycleId", NEW."teamId", NEW.id, NEW.number, 'added',
        event_at, NEW.estimate, NULL, NEW.status, NEW."assigneeId", 'restored', advance_id);
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.estimate IS DISTINCT FROM OLD.estimate THEN
    PERFORM "writeCycleScopeEvent"(NEW."cycleId", NEW."teamId", NEW.id, NEW.number,
      'estimate', event_at, NEW.estimate, OLD.estimate, NEW.status, NEW."assigneeId", reason,
      advance_id);
  END IF;
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    PERFORM "writeCycleScopeEvent"(NEW."cycleId", NEW."teamId", NEW.id, NEW.number, 'state',
      greatest(state_at, event_at), NEW.estimate, NULL, NEW.status, NEW."assigneeId", reason,
      advance_id);
  ELSIF NEW."assigneeId" IS DISTINCT FROM OLD."assigneeId" THEN
    PERFORM "writeCycleScopeEvent"(NEW."cycleId", NEW."teamId", NEW.id, NEW.number,
      'assignee', event_at, NEW.estimate, NULL, NEW.status, NEW."assigneeId", reason,
      advance_id);
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "cycleScopeChange"
AFTER INSERT OR DELETE OR UPDATE OF "cycleId", estimate, status, "assigneeId", "archivedAt" ON "Issue"
FOR EACH ROW EXECUTE FUNCTION "recordCycleScopeChange"();
