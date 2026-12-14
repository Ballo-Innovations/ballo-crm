-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "emailInvalid" TEXT,
ADD COLUMN     "emailInvalidAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "emailInvalid" TEXT,
ADD COLUMN     "emailInvalidAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "MailboxConnection" ADD COLUMN     "sendAs" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "SyncedItem" ADD COLUMN     "sentAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "SyncedItem_connectionId_sentAt_idx" ON "SyncedItem"("connectionId", "sentAt");

