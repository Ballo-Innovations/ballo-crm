-- CreateEnum
CREATE TYPE "MailboxProvider" AS ENUM ('GOOGLE', 'MICROSOFT');

-- CreateEnum
CREATE TYPE "MailboxStatus" AS ENUM ('ACTIVE', 'ERROR', 'REVOKED');

-- CreateEnum
CREATE TYPE "SyncedItemKind" AS ENUM ('EMAIL', 'MEETING');

-- CreateTable
CREATE TABLE "StageChange" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "opportunityId" TEXT NOT NULL,
    "fromStage" "Stage",
    "toStage" "Stage" NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "byId" TEXT,

    CONSTRAINT "StageChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Target" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "userId" TEXT,
    "teamId" TEXT,
    "amount" BIGINT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Target_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ForecastSnapshot" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "takenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "ownerId" TEXT,
    "commit" BIGINT NOT NULL,
    "bestCase" BIGINT NOT NULL,
    "closed" BIGINT NOT NULL,
    "weighted" BIGINT NOT NULL,

    CONSTRAINT "ForecastSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ForecastSnapshotDeal" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "snapshotId" TEXT NOT NULL,
    "opportunityId" TEXT NOT NULL,
    "stage" "Stage" NOT NULL,
    "amount" INTEGER NOT NULL,
    "closeDate" TIMESTAMP(3) NOT NULL,
    "grade" "Grade",

    CONSTRAINT "ForecastSnapshotDeal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailboxConnection" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "userId" TEXT NOT NULL,
    "provider" "MailboxProvider" NOT NULL,
    "address" TEXT NOT NULL,
    "accessTokenEnc" TEXT NOT NULL,
    "refreshTokenEnc" TEXT,
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "MailboxStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastSyncAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MailboxConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SyncedItem" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "connectionId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "kind" "SyncedItemKind" NOT NULL,
    "eventId" TEXT,
    "syncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncedItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebVisitor" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "cookieId" TEXT NOT NULL,
    "leadId" TEXT,
    "contactId" TEXT,
    "accountId" TEXT,
    "companyGuess" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebVisitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WebVisit" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "visitorId" TEXT NOT NULL,
    "page" TEXT NOT NULL,
    "referrer" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebVisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SavedReport" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "name" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "shared" BOOLEAN NOT NULL DEFAULT false,
    "definition" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SavedReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "StageChange_opportunityId_at_idx" ON "StageChange"("opportunityId", "at");

-- CreateIndex
CREATE INDEX "StageChange_organisationId_at_idx" ON "StageChange"("organisationId", "at");

-- CreateIndex
CREATE INDEX "Target_organisationId_periodStart_idx" ON "Target"("organisationId", "periodStart");

-- CreateIndex
CREATE INDEX "ForecastSnapshot_organisationId_takenAt_idx" ON "ForecastSnapshot"("organisationId", "takenAt");

-- CreateIndex
CREATE INDEX "ForecastSnapshotDeal_snapshotId_idx" ON "ForecastSnapshotDeal"("snapshotId");

-- CreateIndex
CREATE INDEX "ForecastSnapshotDeal_organisationId_idx" ON "ForecastSnapshotDeal"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "MailboxConnection_organisationId_userId_provider_key" ON "MailboxConnection"("organisationId", "userId", "provider");

-- CreateIndex
CREATE INDEX "SyncedItem_organisationId_idx" ON "SyncedItem"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "SyncedItem_connectionId_externalId_key" ON "SyncedItem"("connectionId", "externalId");

-- CreateIndex
CREATE UNIQUE INDEX "WebVisitor_organisationId_cookieId_key" ON "WebVisitor"("organisationId", "cookieId");

-- CreateIndex
CREATE INDEX "WebVisit_visitorId_at_idx" ON "WebVisit"("visitorId", "at");

-- CreateIndex
CREATE INDEX "WebVisit_organisationId_idx" ON "WebVisit"("organisationId");

-- CreateIndex
CREATE INDEX "SavedReport_organisationId_ownerId_idx" ON "SavedReport"("organisationId", "ownerId");

-- AddForeignKey
ALTER TABLE "StageChange" ADD CONSTRAINT "StageChange_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StageChange" ADD CONSTRAINT "StageChange_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Target" ADD CONSTRAINT "Target_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ForecastSnapshot" ADD CONSTRAINT "ForecastSnapshot_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ForecastSnapshotDeal" ADD CONSTRAINT "ForecastSnapshotDeal_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ForecastSnapshotDeal" ADD CONSTRAINT "ForecastSnapshotDeal_snapshotId_fkey" FOREIGN KEY ("snapshotId") REFERENCES "ForecastSnapshot"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailboxConnection" ADD CONSTRAINT "MailboxConnection_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncedItem" ADD CONSTRAINT "SyncedItem_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SyncedItem" ADD CONSTRAINT "SyncedItem_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "MailboxConnection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebVisitor" ADD CONSTRAINT "WebVisitor_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebVisit" ADD CONSTRAINT "WebVisit_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebVisit" ADD CONSTRAINT "WebVisit_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "WebVisitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedReport" ADD CONSTRAINT "SavedReport_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill (E17-01): every stage a deal has been in, from the audit trail kept since E1. A
-- created deal has no "from" stage; an update counts only when the stage actually changed.
INSERT INTO "StageChange" ("id", "organisationId", "opportunityId", "fromStage", "toStage", "at", "byId")
SELECT
    'sc_' || a."id",
    a."organisationId",
    a."entityId",
    CASE WHEN a."action" = 'CREATE' THEN NULL ELSE (a."before"->>'stage')::"Stage" END,
    (a."after"->>'stage')::"Stage",
    a."at",
    a."actorId"
FROM "AuditLog" a
JOIN "Opportunity" o ON o."id" = a."entityId" AND o."organisationId" = a."organisationId"
WHERE a."entity" = 'Opportunity'
  AND a."after"->>'stage' IN (SELECT unnest(enum_range(NULL::"Stage"))::text)
  AND (
    a."action" = 'CREATE'
    OR (
      a."action" = 'UPDATE'
      AND a."before"->>'stage' IN (SELECT unnest(enum_range(NULL::"Stage"))::text)
      AND a."before"->>'stage' IS DISTINCT FROM a."after"->>'stage'
    )
  );
