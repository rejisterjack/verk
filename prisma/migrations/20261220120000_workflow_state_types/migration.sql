-- AlterEnum: Triage and Duplicate become state types of their own.
-- The values are added alone: a new enum value cannot be used in the transaction that adds it.
ALTER TYPE "WorkflowStatusType" ADD VALUE 'duplicate';
ALTER TYPE "WorkflowStatusType" ADD VALUE 'triage';
