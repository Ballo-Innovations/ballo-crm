-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "leadAlertEmail" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "leadDigest" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "LeadAlert" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "userId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "failure" TEXT,

    CONSTRAINT "LeadAlert_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LeadAlert_organisationId_sentAt_idx" ON "LeadAlert"("organisationId", "sentAt");

-- CreateIndex
CREATE INDEX "LeadAlert_leadId_idx" ON "LeadAlert"("leadId");

-- AddForeignKey
ALTER TABLE "LeadAlert" ADD CONSTRAINT "LeadAlert_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LeadAlert" ADD CONSTRAINT "LeadAlert_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

