-- CreateEnum
CREATE TYPE "LeadChannel" AS ENUM ('MANUAL', 'WEB_FORM', 'EMAIL', 'SMS', 'API');

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "channel" "LeadChannel" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "channelRef" TEXT,
ADD COLUMN     "intake" JSONB;

-- CreateIndex
CREATE INDEX "Lead_channel_idx" ON "Lead"("channel");

-- CreateIndex
CREATE UNIQUE INDEX "Lead_channel_channelRef_key" ON "Lead"("channel", "channelRef");

