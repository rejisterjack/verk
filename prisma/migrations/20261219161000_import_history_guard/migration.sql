-- When Linear supplies the exact transition times, replay them within the issue transaction.
CREATE OR REPLACE TRIGGER "issueWorkflowChange"
AFTER UPDATE OF status, "workflowStatusId" ON "Issue"
FOR EACH ROW WHEN (
  (OLD.status IS DISTINCT FROM NEW.status OR OLD."workflowStatusId" IS DISTINCT FROM NEW."workflowStatusId")
  AND current_setting('verk.replaying_history', true) IS DISTINCT FROM 'on'
)
EXECUTE FUNCTION "recordIssueWorkflowChange"();
