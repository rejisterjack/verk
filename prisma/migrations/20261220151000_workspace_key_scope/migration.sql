-- AlterTable
ALTER TABLE "WorkspaceApiKey" ADD COLUMN     "allowedTeamIds" TEXT[] DEFAULT ARRAY[]::TEXT[];
