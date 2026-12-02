-- CreateEnum
CREATE TYPE "LeadKind" AS ENUM ('NEW_BUSINESS', 'RENEWAL', 'EXPANSION', 'WINBACK');

-- CreateEnum
CREATE TYPE "LeadLawfulBasis" AS ENUM ('ASKED_US', 'PUBLIC_BUSINESS_LISTING', 'EXISTING_CUSTOMER');

-- CreateEnum
CREATE TYPE "LeadTriage" AS ENUM ('SALES', 'SUPPORT', 'SUPPLIER', 'JOB_SEEKER', 'SPAM');

-- CreateEnum
CREATE TYPE "MessageDirection" AS ENUM ('IN', 'OUT');

-- CreateEnum
CREATE TYPE "IdentityKind" AS ENUM ('EMAIL', 'PHONE', 'WHATSAPP', 'MESSENGER', 'INSTAGRAM', 'X', 'LINKEDIN', 'TIKTOK');

-- CreateEnum
CREATE TYPE "LeadSourceRunStatus" AS ENUM ('RUNNING', 'OK', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "ChannelProvider" AS ENUM ('WHATSAPP', 'FACEBOOK', 'INSTAGRAM', 'LINKEDIN', 'TIKTOK', 'X', 'GOOGLE_ADS', 'MAILBOX', 'CALENDAR', 'TELEPHONY');

-- CreateEnum
CREATE TYPE "ConnectionStatus" AS ENUM ('CONNECTED', 'NEEDS_ATTENTION', 'DISCONNECTED');

-- CreateEnum
CREATE TYPE "IntakeLinkKind" AS ENUM ('PARTNER', 'EVENT', 'WEBINAR');

-- CreateEnum
CREATE TYPE "DoNotContactKind" AS ENUM ('EMAIL', 'PHONE', 'DOMAIN', 'CHANNEL_ID');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LeadChannel" ADD VALUE 'WHATSAPP';
ALTER TYPE "LeadChannel" ADD VALUE 'FACEBOOK';
ALTER TYPE "LeadChannel" ADD VALUE 'INSTAGRAM';
ALTER TYPE "LeadChannel" ADD VALUE 'LINKEDIN';
ALTER TYPE "LeadChannel" ADD VALUE 'X';
ALTER TYPE "LeadChannel" ADD VALUE 'TIKTOK';
ALTER TYPE "LeadChannel" ADD VALUE 'ADS';
ALTER TYPE "LeadChannel" ADD VALUE 'CHAT';
ALTER TYPE "LeadChannel" ADD VALUE 'PHONE';
ALTER TYPE "LeadChannel" ADD VALUE 'EVENT';
ALTER TYPE "LeadChannel" ADD VALUE 'REFERRAL';
ALTER TYPE "LeadChannel" ADD VALUE 'IMPORT';
ALTER TYPE "LeadChannel" ADD VALUE 'CALENDAR';
ALTER TYPE "LeadChannel" ADD VALUE 'TENDER';
ALTER TYPE "LeadChannel" ADD VALUE 'WEB';
ALTER TYPE "LeadChannel" ADD VALUE 'NEWS';
ALTER TYPE "LeadChannel" ADD VALUE 'REGISTRY';
ALTER TYPE "LeadChannel" ADD VALUE 'SIGNAL';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "LeadStatus" ADD VALUE 'SUGGESTED';
ALTER TYPE "LeadStatus" ADD VALUE 'REJECTED';

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "accountId" TEXT,
ADD COLUMN     "assignedAt" TIMESTAMP(3),
ADD COLUMN     "campaign" TEXT,
ADD COLUMN     "confidence" INTEGER,
ADD COLUMN     "contractId" TEXT,
ADD COLUMN     "enrichment" JSONB,
ADD COLUMN     "firstTouchAt" TIMESTAMP(3),
ADD COLUMN     "fitFactors" JSONB,
ADD COLUMN     "fitScore" INTEGER,
ADD COLUMN     "grade" "Grade",
ADD COLUMN     "kind" "LeadKind" NOT NULL DEFAULT 'NEW_BUSINESS',
ADD COLUMN     "lawfulBasis" "LeadLawfulBasis",
ADD COLUMN     "rejectedReason" TEXT,
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedById" TEXT,
ADD COLUMN     "slaDueAt" TIMESTAMP(3),
ADD COLUMN     "sourceKey" TEXT,
ADD COLUMN     "triage" "LeadTriage",
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "LeadEvidence" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "leadId" TEXT NOT NULL,
    "url" TEXT,
    "title" TEXT,
    "snippet" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "capturedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadMessage" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "leadId" TEXT NOT NULL,
    "channel" "LeadChannel" NOT NULL,
    "direction" "MessageDirection" NOT NULL,
    "externalId" TEXT,
    "body" TEXT NOT NULL,
    "status" TEXT,
    "sentById" TEXT,
    "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadIdentity" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "kind" "IdentityKind" NOT NULL,
    "value" TEXT NOT NULL,
    "leadId" TEXT,
    "contactId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LeadIdentity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadSource" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "key" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "intervalMinutes" INTEGER,
    "threshold" INTEGER NOT NULL DEFAULT 70,
    "config" JSONB NOT NULL DEFAULT '{}',
    "secret" TEXT,
    "lastRunAt" TIMESTAMP(3),
    "lastStatus" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadSource_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadSourceRun" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "sourceId" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "status" "LeadSourceRunStatus" NOT NULL DEFAULT 'RUNNING',
    "fetched" INTEGER NOT NULL DEFAULT 0,
    "created" INTEGER NOT NULL DEFAULT 0,
    "suggested" INTEGER NOT NULL DEFAULT 0,
    "merged" INTEGER NOT NULL DEFAULT 0,
    "duplicate" INTEGER NOT NULL DEFAULT 0,
    "suppressed" INTEGER NOT NULL DEFAULT 0,
    "rejected" INTEGER NOT NULL DEFAULT 0,
    "searches" INTEGER NOT NULL DEFAULT 0,
    "fetches" INTEGER NOT NULL DEFAULT 0,
    "aiCalls" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "triggeredById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "LeadSourceRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChannelConnection" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "provider" "ChannelProvider" NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "label" TEXT,
    "token" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "status" "ConnectionStatus" NOT NULL DEFAULT 'CONNECTED',
    "connectedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChannelConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "IntakeLink" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "kind" "IntakeLinkKind" NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "ownerId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "IntakeLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WatchedPage" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "url" TEXT NOT NULL,
    "leadId" TEXT,
    "accountId" TEXT,
    "contentHash" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "lastCheckedAt" TIMESTAMP(3),
    "lastChangedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WatchedPage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "LeadProfile" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "products" TEXT[],
    "sectors" "Sector"[],
    "sizeBands" TEXT[],
    "buyerRoles" TEXT[],
    "countries" TEXT[],
    "regions" TEXT[],
    "towns" TEXT[],
    "signals" TEXT[],
    "searchPhrases" TEXT[],
    "keywords" TEXT[],
    "excludedSectors" "Sector"[],
    "competitors" TEXT[],
    "partners" TEXT[],
    "exampleCustomers" TEXT[],
    "origin" TEXT NOT NULL DEFAULT 'TEMPLATE',
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LeadProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DoNotContact" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "kind" "DoNotContactKind" NOT NULL,
    "value" TEXT NOT NULL,
    "reason" TEXT,
    "origin" TEXT NOT NULL DEFAULT 'MANUAL',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DoNotContact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LeadEvidence_leadId_idx" ON "LeadEvidence"("leadId");

-- CreateIndex
CREATE INDEX "LeadEvidence_organisationId_idx" ON "LeadEvidence"("organisationId");

-- CreateIndex
CREATE INDEX "LeadMessage_leadId_sentAt_idx" ON "LeadMessage"("leadId", "sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "LeadMessage_organisationId_channel_externalId_key" ON "LeadMessage"("organisationId", "channel", "externalId");

-- CreateIndex
CREATE INDEX "LeadIdentity_leadId_idx" ON "LeadIdentity"("leadId");

-- CreateIndex
CREATE INDEX "LeadIdentity_contactId_idx" ON "LeadIdentity"("contactId");

-- CreateIndex
CREATE UNIQUE INDEX "LeadIdentity_organisationId_kind_value_key" ON "LeadIdentity"("organisationId", "kind", "value");

-- CreateIndex
CREATE UNIQUE INDEX "LeadSource_organisationId_key_key" ON "LeadSource"("organisationId", "key");

-- CreateIndex
CREATE INDEX "LeadSourceRun_organisationId_sourceKey_startedAt_idx" ON "LeadSourceRun"("organisationId", "sourceKey", "startedAt");

-- CreateIndex
CREATE INDEX "ChannelConnection_organisationId_idx" ON "ChannelConnection"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "ChannelConnection_provider_externalAccountId_key" ON "ChannelConnection"("provider", "externalAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "IntakeLink_tokenHash_key" ON "IntakeLink"("tokenHash");

-- CreateIndex
CREATE INDEX "IntakeLink_organisationId_idx" ON "IntakeLink"("organisationId");

-- CreateIndex
CREATE INDEX "WatchedPage_organisationId_idx" ON "WatchedPage"("organisationId");

-- CreateIndex
CREATE INDEX "WatchedPage_leadId_idx" ON "WatchedPage"("leadId");

-- CreateIndex
CREATE INDEX "WatchedPage_accountId_idx" ON "WatchedPage"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "LeadProfile_organisationId_key" ON "LeadProfile"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "DoNotContact_organisationId_kind_value_key" ON "DoNotContact"("organisationId", "kind", "value");

-- CreateIndex
CREATE INDEX "Lead_organisationId_status_createdAt_idx" ON "Lead"("organisationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "Lead_organisationId_sourceKey_idx" ON "Lead"("organisationId", "sourceKey");

-- CreateIndex
CREATE INDEX "Lead_accountId_idx" ON "Lead"("accountId");

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadEvidence" ADD CONSTRAINT "LeadEvidence_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadEvidence" ADD CONSTRAINT "LeadEvidence_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadMessage" ADD CONSTRAINT "LeadMessage_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadMessage" ADD CONSTRAINT "LeadMessage_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadIdentity" ADD CONSTRAINT "LeadIdentity_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadIdentity" ADD CONSTRAINT "LeadIdentity_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadIdentity" ADD CONSTRAINT "LeadIdentity_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadSource" ADD CONSTRAINT "LeadSource_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadSourceRun" ADD CONSTRAINT "LeadSourceRun_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadSourceRun" ADD CONSTRAINT "LeadSourceRun_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "LeadSource"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelConnection" ADD CONSTRAINT "ChannelConnection_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntakeLink" ADD CONSTRAINT "IntakeLink_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchedPage" ADD CONSTRAINT "WatchedPage_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchedPage" ADD CONSTRAINT "WatchedPage_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WatchedPage" ADD CONSTRAINT "WatchedPage_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadProfile" ADD CONSTRAINT "LeadProfile_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DoNotContact" ADD CONSTRAINT "DoNotContact_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
