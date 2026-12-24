ALTER TABLE "NotificationPreference"
  ADD COLUMN "emailMuted" "NotificationType"[] DEFAULT ARRAY[]::"NotificationType"[],
  ADD COLUMN "browserMuted" "NotificationType"[] DEFAULT ARRAY[]::"NotificationType"[];
ALTER TABLE "Notification" ADD COLUMN "threadKey" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "deliveryKey" TEXT,
  ADD COLUMN "surfacedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "Notification" SET "threadKey"=COALESCE('issue:' || "issueId",'notice:' || id),
  "surfacedAt"=COALESCE("unsnoozedAt","createdAt");
CREATE UNIQUE INDEX "Notification_deliveryKey_key" ON "Notification"("deliveryKey");
CREATE INDEX "Notification_userId_archivedAt_threadKey_surfacedAt_idx" ON "Notification"("userId","archivedAt","threadKey","surfacedAt");
CREATE INDEX "Notification_snoozedUntil_idx" ON "Notification"("snoozedUntil");
CREATE FUNCTION "notificationThread"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW."threadKey" := COALESCE('issue:' || NEW."issueId",'notice:' || NEW.id);
  IF TG_OP = 'INSERT' THEN NEW."surfacedAt" := NEW."createdAt";
  ELSIF NEW."unsnoozedAt" IS DISTINCT FROM OLD."unsnoozedAt" AND NEW."unsnoozedAt" IS NOT NULL THEN
    NEW."surfacedAt" := NEW."unsnoozedAt";
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "notificationThreadKey" BEFORE INSERT OR UPDATE OF "issueId","unsnoozedAt"
ON "Notification" FOR EACH ROW EXECUTE FUNCTION "notificationThread"();
