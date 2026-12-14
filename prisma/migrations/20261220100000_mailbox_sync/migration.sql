-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "syncFullBody" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "MailboxConnection" ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "syncCalendar" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "syncMail" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "syncedTo" TIMESTAMP(3),
ADD COLUMN     "tokenExpiresAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "SyncedItem" ADD COLUMN     "leadMessageId" TEXT,
ADD COLUMN     "private" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "SyncedItem_organisationId_kind_externalId_idx" ON "SyncedItem"("organisationId", "kind", "externalId");

