ALTER TABLE WebhookDelivery ADD COLUMN eventId TEXT;
ALTER TABLE WebhookDelivery ADD COLUMN linearEvent TEXT;
CREATE UNIQUE INDEX WebhookDelivery_event_key ON WebhookDelivery(webhookId,eventId);
CREATE INDEX WebhookDelivery_due ON WebhookDelivery(status,nextAttemptAt);
UPDATE WebhookDelivery SET status='failed',lastError='Interrupted attempt' WHERE status='processing';
UPDATE WebhookDelivery SET lastError='Delivery failed' WHERE lastError IS NOT NULL;
CREATE TRIGGER Webhook_revoke_pending AFTER UPDATE OF disabledAt,url,format,events,resourceTypes ON Webhook
WHEN NEW.disabledAt IS NOT NULL OR OLD.url<>NEW.url OR OLD.format<>NEW.format OR OLD.events<>NEW.events OR OLD.resourceTypes<>NEW.resourceTypes
BEGIN
  UPDATE WebhookDelivery SET status='canceled',nextAttemptAt=NULL,lastError='Subscription changed'
  WHERE teamId=NEW.teamId AND webhookId=NEW.id AND status IN ('pending','processing','failed');
END;
