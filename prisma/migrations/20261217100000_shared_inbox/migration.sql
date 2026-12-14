-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "inboxResponseMinutes" INTEGER NOT NULL DEFAULT 60;

-- CreateTable
CREATE TABLE "InboxThread" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "contactId" TEXT NOT NULL,
    "assigneeId" TEXT,
    "assignedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "replyingById" TEXT,
    "replyingAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InboxThread_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InboxThread_organisationId_assigneeId_idx" ON "InboxThread"("organisationId", "assigneeId");

-- CreateIndex
CREATE UNIQUE INDEX "InboxThread_organisationId_contactId_key" ON "InboxThread"("organisationId", "contactId");

-- AddForeignKey
ALTER TABLE "InboxThread" ADD CONSTRAINT "InboxThread_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboxThread" ADD CONSTRAINT "InboxThread_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

