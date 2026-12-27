-- Existing accounts must explicitly opt into outbound email.
ALTER TABLE "NotificationPreference" ADD COLUMN "emailMode" TEXT NOT NULL DEFAULT 'off'
  CHECK ("emailMode" IN ('off','immediate','daily'));
CREATE INDEX IF NOT EXISTS "Notification_mail_window_idx" ON "Notification"("userId","teamId","createdAt");
CREATE INDEX IF NOT EXISTS "Issue_children_idx" ON "Issue"("teamId","parentId","order","number" DESC);

-- Requester address ownership is scoped to one request and tracking credential.
ALTER TABLE "AskRequest" ADD COLUMN "emailVerifiedAt" INTEGER;
ALTER TABLE "AskRequest" ADD COLUMN "emailCodeHash" TEXT;
ALTER TABLE "AskRequest" ADD COLUMN "emailCodeExpiresAt" INTEGER;
