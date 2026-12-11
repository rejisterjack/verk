-- CreateTable
CREATE TABLE "ToolIdempotencyKey" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "tool" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "argsHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "result" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ToolIdempotencyKey_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ToolIdempotencyKey_expiresAt_idx" ON "ToolIdempotencyKey"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ToolIdempotencyKey_teamId_tool_key_key" ON "ToolIdempotencyKey"("teamId", "tool", "key");

-- AddForeignKey
ALTER TABLE "ToolIdempotencyKey" ADD CONSTRAINT "ToolIdempotencyKey_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;

