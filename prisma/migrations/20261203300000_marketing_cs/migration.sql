-- CreateEnum
CREATE TYPE "SegmentKind" AS ENUM ('STATIC', 'DYNAMIC');

-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'SCHEDULED', 'SENDING', 'SENT', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SendTimeMode" AS ENUM ('NOW', 'SCHEDULED', 'BEST_TIME');

-- CreateEnum
CREATE TYPE "CampaignSendStatus" AS ENUM ('QUEUED', 'SENT', 'DELIVERED', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "HandoverStatus" AS ENUM ('OPEN', 'IN_PROGRESS', 'DONE');

-- CreateEnum
CREATE TYPE "CaseSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH', 'CRITICAL');

-- CreateEnum
CREATE TYPE "CaseStatus" AS ENUM ('OPEN', 'PENDING', 'RESOLVED');

-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "campaignApprovalOver" INTEGER NOT NULL DEFAULT 500;

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "consentAt" TIMESTAMP(3),
ADD COLUMN     "consentMarketing" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "consentSource" TEXT;

-- AlterTable
ALTER TABLE "SequenceStep" ADD COLUMN     "splitSeed" TEXT,
ADD COLUMN     "variants" JSONB;

-- AlterTable
ALTER TABLE "SequenceEvent" ADD COLUMN     "variant" TEXT;

-- CreateTable
CREATE TABLE "Segment" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "name" TEXT NOT NULL,
    "kind" "SegmentKind" NOT NULL DEFAULT 'DYNAMIC',
    "filter" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Segment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SegmentMember" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "segmentId" TEXT NOT NULL,
    "contactId" TEXT,
    "leadId" TEXT,
    "addedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SegmentMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "name" TEXT NOT NULL,
    "channel" "TemplateChannel" NOT NULL,
    "templateId" TEXT,
    "segmentId" TEXT,
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "sendTime" "SendTimeMode" NOT NULL DEFAULT 'NOW',
    "scheduledAt" TIMESTAMP(3),
    "variants" JSONB,
    "splitSeed" TEXT,
    "winner" TEXT,
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "testSentAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CampaignSend" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "campaignId" TEXT NOT NULL,
    "contactId" TEXT,
    "leadId" TEXT,
    "address" TEXT NOT NULL,
    "variant" TEXT,
    "status" "CampaignSendStatus" NOT NULL DEFAULT 'QUEUED',
    "reason" TEXT,
    "sentAt" TIMESTAMP(3),
    "deliveredAt" TIMESTAMP(3),
    "repliedAt" TIMESTAMP(3),
    "optedOutAt" TIMESTAMP(3),
    "createdLeadId" TEXT,

    CONSTRAINT "CampaignSend_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SendTimeStat" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "channel" "TemplateChannel" NOT NULL,
    "weekday" INTEGER NOT NULL,
    "hour" INTEGER NOT NULL,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "replied" INTEGER NOT NULL DEFAULT 0,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SendTimeStat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HandoverTemplate" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "productCode" TEXT,
    "steps" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HandoverTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Handover" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "opportunityId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "deliveryOwnerId" TEXT,
    "status" "HandoverStatus" NOT NULL DEFAULT 'OPEN',
    "wonAt" TIMESTAMP(3) NOT NULL,
    "liveAt" TIMESTAMP(3),
    "welcomeSentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Handover_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HandoverItem" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "handoverId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "doneAt" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "ownerId" TEXT,

    CONSTRAINT "HandoverItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SupportCase" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "accountId" TEXT NOT NULL,
    "contactId" TEXT,
    "subject" TEXT NOT NULL,
    "body" TEXT,
    "severity" "CaseSeverity" NOT NULL DEFAULT 'MEDIUM',
    "status" "CaseStatus" NOT NULL DEFAULT 'OPEN',
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "ownerId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "externalRef" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SupportCase_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Segment_organisationId_idx" ON "Segment"("organisationId");

-- CreateIndex
CREATE INDEX "SegmentMember_organisationId_idx" ON "SegmentMember"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "SegmentMember_segmentId_contactId_key" ON "SegmentMember"("segmentId", "contactId");

-- CreateIndex
CREATE UNIQUE INDEX "SegmentMember_segmentId_leadId_key" ON "SegmentMember"("segmentId", "leadId");

-- CreateIndex
CREATE INDEX "Campaign_organisationId_status_idx" ON "Campaign"("organisationId", "status");

-- CreateIndex
CREATE INDEX "CampaignSend_organisationId_idx" ON "CampaignSend"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignSend_campaignId_contactId_key" ON "CampaignSend"("campaignId", "contactId");

-- CreateIndex
CREATE UNIQUE INDEX "CampaignSend_campaignId_leadId_key" ON "CampaignSend"("campaignId", "leadId");

-- CreateIndex
CREATE UNIQUE INDEX "SendTimeStat_organisationId_channel_weekday_hour_key" ON "SendTimeStat"("organisationId", "channel", "weekday", "hour");

-- CreateIndex
CREATE UNIQUE INDEX "HandoverTemplate_organisationId_productCode_key" ON "HandoverTemplate"("organisationId", "productCode");

-- CreateIndex
CREATE UNIQUE INDEX "Handover_opportunityId_key" ON "Handover"("opportunityId");

-- CreateIndex
CREATE INDEX "Handover_organisationId_status_idx" ON "Handover"("organisationId", "status");

-- CreateIndex
CREATE INDEX "Handover_accountId_idx" ON "Handover"("accountId");

-- CreateIndex
CREATE INDEX "HandoverItem_organisationId_idx" ON "HandoverItem"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "HandoverItem_handoverId_position_key" ON "HandoverItem"("handoverId", "position");

-- CreateIndex
CREATE INDEX "SupportCase_accountId_status_idx" ON "SupportCase"("accountId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "SupportCase_organisationId_source_externalRef_key" ON "SupportCase"("organisationId", "source", "externalRef");

-- AddForeignKey
ALTER TABLE "Segment" ADD CONSTRAINT "Segment_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SegmentMember" ADD CONSTRAINT "SegmentMember_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SegmentMember" ADD CONSTRAINT "SegmentMember_segmentId_fkey" FOREIGN KEY ("segmentId") REFERENCES "Segment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SegmentMember" ADD CONSTRAINT "SegmentMember_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SegmentMember" ADD CONSTRAINT "SegmentMember_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_segmentId_fkey" FOREIGN KEY ("segmentId") REFERENCES "Segment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignSend" ADD CONSTRAINT "CampaignSend_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignSend" ADD CONSTRAINT "CampaignSend_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignSend" ADD CONSTRAINT "CampaignSend_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CampaignSend" ADD CONSTRAINT "CampaignSend_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SendTimeStat" ADD CONSTRAINT "SendTimeStat_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HandoverTemplate" ADD CONSTRAINT "HandoverTemplate_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Handover" ADD CONSTRAINT "Handover_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Handover" ADD CONSTRAINT "Handover_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Handover" ADD CONSTRAINT "Handover_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HandoverItem" ADD CONSTRAINT "HandoverItem_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HandoverItem" ADD CONSTRAINT "HandoverItem_handoverId_fkey" FOREIGN KEY ("handoverId") REFERENCES "Handover"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SupportCase" ADD CONSTRAINT "SupportCase_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Copy (E19-01): marketing consent moves to the person. Every contact at an account that had
-- agreed gets that consent once, saying where it came from; Account.consentMarketing stays.
UPDATE "Contact" c
SET "consentMarketing" = true,
    "consentAt" = a."updatedAt",
    "consentSource" = 'account'
FROM "Account" a
WHERE c."accountId" = a."id"
  AND a."consentMarketing" = true
  AND c."consentMarketing" = false;
