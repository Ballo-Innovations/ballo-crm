-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "siteConsentBanner" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "siteHighIntent" TEXT[] DEFAULT ARRAY['/pricing', '/contact']::TEXT[],
ADD COLUMN     "siteKey" TEXT,
ADD COLUMN     "siteTracking" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "SiteVisitor" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "visitorKey" TEXT NOT NULL,
    "leadId" TEXT,
    "contactId" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAlertAt" TIMESTAMP(3),

    CONSTRAINT "SiteVisitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PageView" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "visitorId" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "title" TEXT,
    "referrerHost" TEXT,
    "highIntent" BOOLEAN NOT NULL DEFAULT false,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PageView_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SiteVisitor_leadId_idx" ON "SiteVisitor"("leadId");

-- CreateIndex
CREATE INDEX "SiteVisitor_contactId_idx" ON "SiteVisitor"("contactId");

-- CreateIndex
CREATE UNIQUE INDEX "SiteVisitor_organisationId_visitorKey_key" ON "SiteVisitor"("organisationId", "visitorKey");

-- CreateIndex
CREATE INDEX "PageView_organisationId_at_idx" ON "PageView"("organisationId", "at");

-- CreateIndex
CREATE INDEX "PageView_visitorId_at_idx" ON "PageView"("visitorId", "at");

-- CreateIndex
CREATE UNIQUE INDEX "Organisation_siteKey_key" ON "Organisation"("siteKey");

-- AddForeignKey
ALTER TABLE "SiteVisitor" ADD CONSTRAINT "SiteVisitor_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteVisitor" ADD CONSTRAINT "SiteVisitor_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SiteVisitor" ADD CONSTRAINT "SiteVisitor_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageView" ADD CONSTRAINT "PageView_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PageView" ADD CONSTRAINT "PageView_visitorId_fkey" FOREIGN KEY ("visitorId") REFERENCES "SiteVisitor"("id") ON DELETE CASCADE ON UPDATE CASCADE;

