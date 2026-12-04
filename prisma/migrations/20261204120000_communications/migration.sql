-- Communications: template library, WhatsApp template review, campaign content, guardrails.
CREATE TYPE "TemplateApproval" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED');
CREATE TYPE "WhatsAppTemplateStatus" AS ENUM ('NOT_SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED');

ALTER TABLE "MessageTemplate"
  ADD COLUMN "purpose" TEXT,
  ADD COLUMN "language" TEXT NOT NULL DEFAULT 'en',
  ADD COLUMN "design" JSONB,
  ADD COLUMN "approval" "TemplateApproval" NOT NULL DEFAULT 'APPROVED',
  ADD COLUMN "approvedById" TEXT,
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "waName" TEXT,
  ADD COLUMN "waCategory" TEXT,
  ADD COLUMN "waHeader" TEXT,
  ADD COLUMN "waFooter" TEXT,
  ADD COLUMN "waButtons" JSONB,
  ADD COLUMN "waStatus" "WhatsAppTemplateStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
  ADD COLUMN "waReason" TEXT,
  ADD COLUMN "waSubmittedAt" TIMESTAMP(3);

ALTER TABLE "Campaign"
  ADD COLUMN "playKey" TEXT,
  ADD COLUMN "audience" TEXT,
  ADD COLUMN "subject" TEXT,
  ADD COLUMN "body" TEXT,
  ADD COLUMN "materialId" TEXT;

ALTER TABLE "CampaignSend" ADD COLUMN "messageId" TEXT;
CREATE INDEX "CampaignSend_messageId_idx" ON "CampaignSend"("messageId");

ALTER TABLE "Organisation"
  ADD COLUMN "commsQuietStart" INTEGER NOT NULL DEFAULT 19,
  ADD COLUMN "commsQuietEnd" INTEGER NOT NULL DEFAULT 7,
  ADD COLUMN "commsDailyLimit" INTEGER NOT NULL DEFAULT 1000,
  ADD COLUMN "commsCapDays" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN "templateApproval" BOOLEAN NOT NULL DEFAULT false;
