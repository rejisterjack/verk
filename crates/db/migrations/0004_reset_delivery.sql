-- Existing reset links cannot establish which account originally owned an address.
DELETE FROM "VerificationToken" WHERE "identifier" LIKE 'reset:%';
ALTER TABLE "VerificationToken" ADD COLUMN "resetUserId" TEXT REFERENCES "User"("id") ON DELETE CASCADE;
CREATE TABLE "ResetDelivery" (
    "id" TEXT PRIMARY KEY NOT NULL,
    "tokenHash" TEXT NOT NULL UNIQUE REFERENCES "VerificationToken"("token") ON DELETE CASCADE,
    "payload" TEXT NOT NULL,
    "nextAttempt" INTEGER NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX "ResetDelivery_due" ON "ResetDelivery" ("nextAttempt");
