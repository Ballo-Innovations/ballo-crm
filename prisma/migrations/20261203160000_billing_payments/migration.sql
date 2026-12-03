-- E12-10, billing and payment for plans. Forward-only and additive: two nullable columns on
-- Organisation (the end of the paid month, a cheaper plan scheduled for the next renewal) and the
-- Payment table, which carries organisationId like every business table (ADR-005), so the
-- row-level security policy of E12-09 covers it. Existing organisations keep paidUntil NULL,
-- which leaves their access exactly as it was.

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'PAID', 'FAILED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "PaymentKind" AS ENUM ('NEW', 'RENEWAL', 'UPGRADE');

-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "nextPlan" "Plan",
ADD COLUMN     "paidUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "reference" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerRef" TEXT,
    "kind" "PaymentKind" NOT NULL,
    "plan" "Plan" NOT NULL,
    "seats" INTEGER NOT NULL,
    "pricePerSeat" INTEGER NOT NULL,
    "credit" INTEGER NOT NULL DEFAULT 0,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'ZMW',
    "method" TEXT NOT NULL,
    "network" TEXT,
    "accountMasked" TEXT NOT NULL,
    "periodStart" TIMESTAMP(3) NOT NULL,
    "periodEnd" TIMESTAMP(3) NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "failureReason" TEXT,
    "invoiceNumber" TEXT,
    "requestedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Payment_reference_key" ON "Payment"("reference");

-- CreateIndex
CREATE INDEX "Payment_organisationId_createdAt_idx" ON "Payment"("organisationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_organisationId_invoiceNumber_key" ON "Payment"("organisationId", "invoiceNumber");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

