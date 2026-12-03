-- Contract lifecycle: activation, expiry, termination, cancel (VOIDED), renewals, signing
-- order, reminders and link expiry, template archive, BalloAds email templates.
ALTER TYPE "ContractStatus" ADD VALUE 'VOIDED';

ALTER TABLE "ContractTemplate" ADD COLUMN "archivedAt" TIMESTAMP(3),
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "Contract" ADD COLUMN "body" TEXT,
ADD COLUMN "templateVersion" INTEGER,
ADD COLUMN "terminatedAt" TIMESTAMP(3),
ADD COLUMN "terminationReason" TEXT,
ADD COLUMN "voidedAt" TIMESTAMP(3),
ADD COLUMN "voidReason" TEXT,
ADD COLUMN "renewalNotifiedMark" INTEGER,
ADD COLUMN "renewedFromId" TEXT;

CREATE UNIQUE INDEX "Contract_renewedFromId_key" ON "Contract"("renewedFromId");
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_renewedFromId_fkey" FOREIGN KEY ("renewedFromId") REFERENCES "Contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Signer" ADD COLUMN "sentAt" TIMESTAMP(3),
ADD COLUMN "viewedAt" TIMESTAMP(3),
ADD COLUMN "remindedAt" TIMESTAMP(3),
ADD COLUMN "reminderCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "expiresAt" TIMESTAMP(3);

-- Signers already out were all emailed when the contract was sent.
UPDATE "Signer" s SET "sentAt" = c."updatedAt" FROM "Contract" c
WHERE s."contractId" = c.id AND c.status IN ('SENT', 'PARTIALLY_SIGNED') AND s."signedAt" IS NULL;

ALTER TABLE "Organisation" ADD COLUMN "contractEmailTemplates" JSONB;
