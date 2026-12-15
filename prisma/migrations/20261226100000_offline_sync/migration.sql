-- CreateTable
CREATE TABLE "OfflineSync" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "userId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "message" TEXT,
    "queuedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OfflineSync_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "OfflineSync_organisationId_createdAt_idx" ON "OfflineSync"("organisationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "OfflineSync_organisationId_userId_clientId_key" ON "OfflineSync"("organisationId", "userId", "clientId");

-- AddForeignKey
ALTER TABLE "OfflineSync" ADD CONSTRAINT "OfflineSync_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
