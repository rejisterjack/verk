-- Cover every writer, including moves within one status type, bulk edits and automations.
-- Imports and restores insert their original intervals alongside the issue.
CREATE FUNCTION "recordIssueWorkflowChange"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  changed_at timestamp(3);
  span_id text := gen_random_uuid()::text;
  state_name text;
  state_type text;
BEGIN
  SELECT greatest(clock_timestamp() AT TIME ZONE 'UTC', max("startedAt") + interval '1 millisecond', max("endedAt"))
    INTO changed_at FROM "IssueStateHistory" WHERE "issueId" = NEW.id;

  UPDATE "IssueStateHistory" SET "endedAt" = changed_at
    WHERE "issueId" = NEW.id AND "endedAt" IS NULL;

  SELECT name, type::text INTO state_name, state_type FROM "WorkflowStatus"
    WHERE id = NEW."workflowStatusId" AND "teamId" = NEW."teamId";
  INSERT INTO "IssueStateHistory"
    (id, "issueId", "sourceId", "stateId", name, type, "startedAt")
    VALUES (span_id, NEW.id, 'verk:' || span_id, NEW."workflowStatusId",
      coalesce(state_name, NEW.status::text),
      coalesce(state_type, CASE NEW.status::text
        WHEN 'TODO' THEN 'unstarted' WHEN 'IN_PROGRESS' THEN 'started'
        WHEN 'DONE' THEN 'completed' WHEN 'CANCELLED' THEN 'canceled' ELSE 'backlog' END),
      changed_at);
  RETURN NEW;
END;
$$;

CREATE TRIGGER "issueWorkflowChange"
AFTER UPDATE OF status, "workflowStatusId" ON "Issue"
FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status OR
                    OLD."workflowStatusId" IS DISTINCT FROM NEW."workflowStatusId")
EXECUTE FUNCTION "recordIssueWorkflowChange"();
