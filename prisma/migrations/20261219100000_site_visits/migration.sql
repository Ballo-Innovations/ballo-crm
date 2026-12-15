-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "siteConsentBanner" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "siteHighIntent" TEXT[] DEFAULT ARRAY['/pricing', '/contact']::TEXT[],
ADD COLUMN     "siteKey" TEXT,
ADD COLUMN     "siteTracking" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "WebVisitor" ADD COLUMN     "lastAlertAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "WebVisit" ADD COLUMN     "highIntent" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "title" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Organisation_siteKey_key" ON "Organisation"("siteKey");

-- CreateIndex
CREATE INDEX "WebVisitor_leadId_idx" ON "WebVisitor"("leadId");

-- CreateIndex
CREATE INDEX "WebVisitor_contactId_idx" ON "WebVisitor"("contactId");

-- CreateIndex
CREATE INDEX "WebVisit_organisationId_at_idx" ON "WebVisit"("organisationId", "at");

-- Nothing wrote these tables before E17-06, but a stray id must not stop the constraint.
UPDATE "WebVisitor" v SET "leadId" = NULL
WHERE "leadId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Lead" l WHERE l."id" = v."leadId");
UPDATE "WebVisitor" v SET "contactId" = NULL
WHERE "contactId" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "Contact" c WHERE c."id" = v."contactId");

-- AddForeignKey
ALTER TABLE "WebVisitor" ADD CONSTRAINT "WebVisitor_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WebVisitor" ADD CONSTRAINT "WebVisitor_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

