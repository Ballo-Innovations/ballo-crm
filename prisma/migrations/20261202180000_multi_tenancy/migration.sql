-- Multi-tenancy (ADR-005): organisations, memberships and invites, and an organisation on every
-- business table. Data that exists before this migration (the single-company install) moves
-- into one first organisation, "Infratel", so nothing is lost and every user keeps their role.

-- CreateEnum
CREATE TYPE "Plan" AS ENUM ('STARTER', 'GROWTH', 'ENTERPRISE');

-- CreateEnum
CREATE TYPE "OrganisationStatus" AS ENUM ('TRIALING', 'ACTIVE', 'SUSPENDED');

-- CreateTable
CREATE TABLE "Organisation" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "plan" "Plan" NOT NULL DEFAULT 'STARTER',
    "status" "OrganisationStatus" NOT NULL DEFAULT 'TRIALING',
    "trialEndsAt" TIMESTAMP(3),
    "industry" TEXT,
    "onboardedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Organisation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Membership" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'REP',
    "teamId" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Invite" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'REP',
    "teamId" TEXT,
    "token" TEXT NOT NULL,
    "invitedById" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Invite_pkey" PRIMARY KEY ("id")
);

-- The first organisation, only where there is data to keep (an empty database gets none).
INSERT INTO "Organisation" ("id", "name", "slug", "plan", "status", "onboardedAt")
SELECT 'org_infratel', 'Infratel', 'infratel', 'ENTERPRISE', 'ACTIVE', CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "User");

-- Role, team and the active flag move from the user to their membership of that organisation.
INSERT INTO "Membership" ("id", "userId", "organisationId", "role", "teamId", "active")
SELECT 'mem_' || "id", "id", 'org_infratel', "role", "teamId", "active" FROM "User";

-- DropForeignKey
ALTER TABLE "Subscription" DROP CONSTRAINT "Subscription_productCode_fkey";

-- DropIndex
DROP INDEX "Lead_channel_channelRef_key";

-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "AccountPlan" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "AiArtifact" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "ApiKey" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "AuditLog" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "CommitteeMember" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "Contract" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "ContractTemplate" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "EngagementEvent" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "Insight" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "IntegrationLog" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "Opportunity" ADD COLUMN     "organisationId" TEXT;

-- AlterTable: a product gets its own id; its code is now unique per organisation only.
ALTER TABLE "Product" DROP CONSTRAINT "Product_pkey",
ADD COLUMN     "id" TEXT,
ADD COLUMN     "organisationId" TEXT;
UPDATE "Product" SET "id" = 'prod_' || "code";
ALTER TABLE "Product" ALTER COLUMN "id" SET NOT NULL,
ADD CONSTRAINT "Product_pkey" PRIMARY KEY ("id");

-- AlterTable
ALTER TABLE "Recommendation" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "ScoreHistory" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "Signer" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "Subscription" ADD COLUMN     "organisationId" TEXT;

-- AlterTable
ALTER TABLE "User" DROP COLUMN "active",
DROP COLUMN "role",
DROP COLUMN "teamId",
ADD COLUMN     "lastOrganisationId" TEXT,
ADD COLUMN     "platformAdmin" BOOLEAN NOT NULL DEFAULT false;


UPDATE "User" SET "lastOrganisationId" = 'org_infratel';

-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "organisationId" TEXT;

-- Existing rows belong to the first organisation.
UPDATE "Notification" SET "organisationId" = 'org_infratel';
UPDATE "Account" SET "organisationId" = 'org_infratel';
UPDATE "AccountPlan" SET "organisationId" = 'org_infratel';
UPDATE "AiArtifact" SET "organisationId" = 'org_infratel';
UPDATE "ApiKey" SET "organisationId" = 'org_infratel';
UPDATE "AuditLog" SET "organisationId" = 'org_infratel';
UPDATE "CommitteeMember" SET "organisationId" = 'org_infratel';
UPDATE "Contact" SET "organisationId" = 'org_infratel';
UPDATE "Contract" SET "organisationId" = 'org_infratel';
UPDATE "ContractTemplate" SET "organisationId" = 'org_infratel';
UPDATE "EngagementEvent" SET "organisationId" = 'org_infratel';
UPDATE "Insight" SET "organisationId" = 'org_infratel';
UPDATE "IntegrationLog" SET "organisationId" = 'org_infratel';
UPDATE "Lead" SET "organisationId" = 'org_infratel';
UPDATE "Opportunity" SET "organisationId" = 'org_infratel';
UPDATE "Product" SET "organisationId" = 'org_infratel';
UPDATE "Recommendation" SET "organisationId" = 'org_infratel';
UPDATE "ScoreHistory" SET "organisationId" = 'org_infratel';
UPDATE "Signer" SET "organisationId" = 'org_infratel';
UPDATE "Subscription" SET "organisationId" = 'org_infratel';

-- From here on the column is required. Its default reads a session setting that is never set,
-- so a write that does not name its organisation fails instead of landing in the wrong one.
ALTER TABLE "Account" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "AccountPlan" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "AiArtifact" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "ApiKey" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "AuditLog" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "CommitteeMember" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "Contact" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "Contract" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "ContractTemplate" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "EngagementEvent" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "Insight" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "IntegrationLog" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "Lead" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "Opportunity" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "Product" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "Recommendation" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "ScoreHistory" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "Signer" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);
ALTER TABLE "Subscription" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);

-- CreateIndex
CREATE UNIQUE INDEX "Organisation_slug_key" ON "Organisation"("slug");

-- CreateIndex
CREATE INDEX "Membership_organisationId_idx" ON "Membership"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "Membership_userId_organisationId_key" ON "Membership"("userId", "organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "Invite_token_key" ON "Invite"("token");

-- CreateIndex
CREATE INDEX "Invite_organisationId_idx" ON "Invite"("organisationId");

ALTER TABLE "Notification" ALTER COLUMN "organisationId" SET NOT NULL,
ALTER COLUMN "organisationId" SET DEFAULT current_setting('app.organisation_id'::text);

-- CreateIndex
CREATE INDEX "Notification_organisationId_idx" ON "Notification"("organisationId");

-- CreateIndex
CREATE INDEX "Account_organisationId_idx" ON "Account"("organisationId");

-- CreateIndex
CREATE INDEX "AccountPlan_organisationId_idx" ON "AccountPlan"("organisationId");

-- CreateIndex
CREATE INDEX "AiArtifact_organisationId_idx" ON "AiArtifact"("organisationId");

-- CreateIndex
CREATE INDEX "ApiKey_organisationId_idx" ON "ApiKey"("organisationId");

-- CreateIndex
CREATE INDEX "AuditLog_organisationId_idx" ON "AuditLog"("organisationId");

-- CreateIndex
CREATE INDEX "CommitteeMember_organisationId_idx" ON "CommitteeMember"("organisationId");

-- CreateIndex
CREATE INDEX "Contact_organisationId_idx" ON "Contact"("organisationId");

-- CreateIndex
CREATE INDEX "Contract_organisationId_idx" ON "Contract"("organisationId");

-- CreateIndex
CREATE INDEX "ContractTemplate_organisationId_idx" ON "ContractTemplate"("organisationId");

-- CreateIndex
CREATE INDEX "EngagementEvent_organisationId_idx" ON "EngagementEvent"("organisationId");

-- CreateIndex
CREATE INDEX "Insight_organisationId_idx" ON "Insight"("organisationId");

-- CreateIndex
CREATE INDEX "IntegrationLog_organisationId_idx" ON "IntegrationLog"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "Lead_organisationId_channel_channelRef_key" ON "Lead"("organisationId", "channel", "channelRef");

-- CreateIndex
CREATE INDEX "Opportunity_organisationId_idx" ON "Opportunity"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "Product_organisationId_code_key" ON "Product"("organisationId", "code");

-- CreateIndex
CREATE INDEX "Recommendation_organisationId_idx" ON "Recommendation"("organisationId");

-- CreateIndex
CREATE INDEX "ScoreHistory_organisationId_idx" ON "ScoreHistory"("organisationId");

-- CreateIndex
CREATE INDEX "Signer_organisationId_idx" ON "Signer"("organisationId");

-- CreateIndex
CREATE INDEX "Subscription_organisationId_idx" ON "Subscription"("organisationId");

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Invite" ADD CONSTRAINT "Invite_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contact" ADD CONSTRAINT "Contact_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Lead" ADD CONSTRAINT "Lead_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Opportunity" ADD CONSTRAINT "Opportunity_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CommitteeMember" ADD CONSTRAINT "CommitteeMember_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreHistory" ADD CONSTRAINT "ScoreHistory_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Product" ADD CONSTRAINT "Product_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Subscription" ADD CONSTRAINT "Subscription_organisationId_productCode_fkey" FOREIGN KEY ("organisationId", "productCode") REFERENCES "Product"("organisationId", "code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EngagementEvent" ADD CONSTRAINT "EngagementEvent_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountPlan" ADD CONSTRAINT "AccountPlan_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Recommendation" ADD CONSTRAINT "Recommendation_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Insight" ADD CONSTRAINT "Insight_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContractTemplate" ADD CONSTRAINT "ContractTemplate_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contract" ADD CONSTRAINT "Contract_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Signer" ADD CONSTRAINT "Signer_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiKey" ADD CONSTRAINT "ApiKey_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "IntegrationLog" ADD CONSTRAINT "IntegrationLog_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiArtifact" ADD CONSTRAINT "AiArtifact_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
