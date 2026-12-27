-- Durable idempotent effect receipts, outbound delivery outbox, workspace-scoped external entity maps,
-- and one-use loopback passkey browser handoff tokens.

CREATE TABLE IF NOT EXISTS "EffectReceipt" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "effectKind" TEXT NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'completed' CHECK ("status" IN ('pending', 'completed', 'failed')),
  "payloadJson" TEXT NOT NULL DEFAULT '{}',
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  UNIQUE ("workspaceId", "effectKind", "dedupeKey")
);
CREATE INDEX IF NOT EXISTS "EffectReceipt_workspace_kind_idx" ON "EffectReceipt"("workspaceId", "effectKind", "createdAt");

CREATE TABLE IF NOT EXISTS "OutboundDelivery" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "channel" TEXT NOT NULL CHECK ("channel" IN ('mail', 'digest', 'webhook', 'notification', 'connector')),
  "recipient" TEXT NOT NULL,
  "dedupeKey" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending' CHECK ("status" IN ('pending', 'sending', 'sent', 'failed', 'suppressed')),
  "attempts" INTEGER NOT NULL DEFAULT 0 CHECK ("attempts" >= 0),
  "nextAttemptAt" INTEGER,
  "lastError" TEXT,
  "payloadJson" TEXT NOT NULL DEFAULT '{}',
  "deliveredAt" INTEGER,
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  UNIQUE ("workspaceId", "channel", "dedupeKey")
);
CREATE INDEX IF NOT EXISTS "OutboundDelivery_due_idx" ON "OutboundDelivery"("status", "nextAttemptAt");

CREATE TABLE IF NOT EXISTS "ExternalEntityMap" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "workspaceId" TEXT NOT NULL REFERENCES "Workspace"("id") ON DELETE CASCADE,
  "provider" TEXT NOT NULL,
  "entityKind" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "localId" TEXT NOT NULL,
  "metadataJson" TEXT NOT NULL DEFAULT '{}',
  "createdAt" INTEGER NOT NULL,
  "updatedAt" INTEGER NOT NULL,
  UNIQUE ("workspaceId", "provider", "entityKind", "externalId")
);
CREATE INDEX IF NOT EXISTS "ExternalEntityMap_local_idx" ON "ExternalEntityMap"("workspaceId", "provider", "entityKind", "localId");

CREATE TABLE IF NOT EXISTS "PasskeyHandoff" (
  "tokenHash" TEXT NOT NULL PRIMARY KEY,
  "ceremonyKind" TEXT NOT NULL CHECK ("ceremonyKind" IN ('register', 'login')),
  "userId" TEXT REFERENCES "User"("id") ON DELETE CASCADE,
  "email" TEXT,
  "returnTo" TEXT NOT NULL DEFAULT '/',
  "consumedAt" INTEGER,
  "expiresAt" INTEGER NOT NULL,
  "createdAt" INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS "PasskeyHandoff_expires_idx" ON "PasskeyHandoff"("expiresAt");