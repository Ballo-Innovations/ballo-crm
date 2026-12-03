-- E12-19: per-organisation webhook secrets. Adds a table only; no existing row changes. An
-- organisation without a row keeps being verified with the environment-wide secret.

-- CreateEnum
CREATE TYPE "WebhookKind" AS ENUM ('EMAIL_INBOUND', 'BALLOADS');

-- CreateTable
CREATE TABLE "WebhookSecret" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "kind" "WebhookKind" NOT NULL,
    "secret" TEXT NOT NULL,
    "previousSecret" TEXT,
    "previousValidUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "rotatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WebhookSecret_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WebhookSecret_organisationId_kind_key" ON "WebhookSecret"("organisationId", "kind");

-- AddForeignKey
ALTER TABLE "WebhookSecret" ADD CONSTRAINT "WebhookSecret_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
