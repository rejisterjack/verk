-- CreateTable
CREATE TABLE "EventHandlerRun" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "handler" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EventHandlerRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrackedSession" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userAgent" TEXT NOT NULL DEFAULT '',
    "browser" TEXT NOT NULL DEFAULT '',
    "os" TEXT NOT NULL DEFAULT '',
    "deviceType" TEXT NOT NULL DEFAULT '',
    "ip" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "TrackedSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EventHandlerRun_eventId_idx" ON "EventHandlerRun"("eventId");

-- CreateIndex
CREATE INDEX "EventHandlerRun_teamId_createdAt_idx" ON "EventHandlerRun"("teamId", "createdAt");

-- CreateIndex
CREATE INDEX "EventHandlerRun_ok_createdAt_idx" ON "EventHandlerRun"("ok", "createdAt");

-- CreateIndex
CREATE INDEX "TrackedSession_userId_revokedAt_idx" ON "TrackedSession"("userId", "revokedAt");

-- CreateIndex
CREATE INDEX "TrackedSession_expiresAt_idx" ON "TrackedSession"("expiresAt");

-- AddForeignKey
ALTER TABLE "EventHandlerRun" ADD CONSTRAINT "EventHandlerRun_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "DomainEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackedSession" ADD CONSTRAINT "TrackedSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
