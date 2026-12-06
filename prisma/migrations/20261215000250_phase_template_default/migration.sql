-- Align PhaseTemplate.description default with the schema (additive follow-up).

-- AlterTable
ALTER TABLE "PhaseTemplate" ALTER COLUMN "description" SET DEFAULT '';
