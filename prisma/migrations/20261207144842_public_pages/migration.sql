-- CreateEnum
CREATE TYPE "PublicPageKind" AS ENUM ('FORM', 'BOOKING');

-- CreateTable
CREATE TABLE "PublicPage" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "slug" TEXT NOT NULL,
    "kind" "PublicPageKind" NOT NULL,
    "title" TEXT NOT NULL,
    "intro" TEXT,
    "fields" JSONB NOT NULL DEFAULT '[]',
    "consentText" TEXT,
    "thankYou" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "minutes" INTEGER,
    "ownerIds" TEXT[],
    "weekdays" INTEGER[],
    "startMinute" INTEGER,
    "endMinute" INTEGER,
    "meetingTypeId" TEXT,
    "submissions" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublicPage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PublicPage_organisationId_slug_key" ON "PublicPage"("organisationId", "slug");

-- AddForeignKey
ALTER TABLE "PublicPage" ADD CONSTRAINT "PublicPage_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
