-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "accountingRef" TEXT;

-- AlterTable
ALTER TABLE "Contract" ADD COLUMN     "accountingPushedAt" TIMESTAMP(3),
ADD COLUMN     "accountingRef" TEXT;

-- AlterTable
ALTER TABLE "Quote" ADD COLUMN     "accountingPushedAt" TIMESTAMP(3),
ADD COLUMN     "accountingRef" TEXT;

-- CreateTable
CREATE TABLE "Connector" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "kind" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "channel" TEXT,
    "events" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "secretEnc" TEXT,
    "secretLast4" TEXT,
    "lastTestedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Connector_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Connector_organisationId_kind_key" ON "Connector"("organisationId", "kind");

-- AddForeignKey
ALTER TABLE "Connector" ADD CONSTRAINT "Connector_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

