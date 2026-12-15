-- CreateEnum
CREATE TYPE "TranscriptSource" AS ENUM ('RECORDING', 'PASTED');

-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "aiAgentOff" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "callRecording" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "recordingRetentionDays" INTEGER NOT NULL DEFAULT 365;

-- AlterTable
ALTER TABLE "Insight" ADD COLUMN     "dedupeKey" TEXT,
ADD COLUMN     "dismissedAt" TIMESTAMP(3),
ADD COLUMN     "dismissedById" TEXT,
ADD COLUMN     "dismissedReason" TEXT,
ADD COLUMN     "opportunityId" TEXT,
ADD COLUMN     "sourceQuote" TEXT;

-- AlterTable
ALTER TABLE "LeadMessage" ADD COLUMN     "automated" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "meta" JSONB;

-- CreateTable
CREATE TABLE "CallRecording" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "engagementEventId" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "durationSeconds" INTEGER,
    "consentRecorded" BOOLEAN NOT NULL DEFAULT false,
    "uploadedById" TEXT,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CallRecording_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Transcript" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "engagementEventId" TEXT NOT NULL,
    "segments" JSONB NOT NULL,
    "language" TEXT NOT NULL DEFAULT 'en',
    "source" "TranscriptSource" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Transcript_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConversationSummary" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "engagementEventId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "nextSteps" JSONB NOT NULL DEFAULT '[]',
    "objections" JSONB NOT NULL DEFAULT '[]',
    "peopleNamed" JSONB NOT NULL DEFAULT '[]',
    "riskFlags" JSONB NOT NULL DEFAULT '[]',
    "model" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "confirmedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConversationSummary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeGap" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "question" TEXT NOT NULL,
    "normalised" TEXT NOT NULL,
    "askedById" TEXT,
    "channel" TEXT NOT NULL,
    "productCode" TEXT,
    "leadId" TEXT,
    "timesAsked" INTEGER NOT NULL DEFAULT 1,
    "lastAskedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeGap_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AgentHandover" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "leadId" TEXT NOT NULL,
    "summary" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "sourceKey" TEXT,
    "bookingId" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AgentHandover_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CallRecording_engagementEventId_key" ON "CallRecording"("engagementEventId");

-- CreateIndex
CREATE INDEX "CallRecording_organisationId_expiresAt_idx" ON "CallRecording"("organisationId", "expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "Transcript_engagementEventId_key" ON "Transcript"("engagementEventId");

-- CreateIndex
CREATE INDEX "Transcript_organisationId_idx" ON "Transcript"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "ConversationSummary_engagementEventId_key" ON "ConversationSummary"("engagementEventId");

-- CreateIndex
CREATE INDEX "ConversationSummary_organisationId_confirmedAt_idx" ON "ConversationSummary"("organisationId", "confirmedAt");

-- CreateIndex
CREATE INDEX "KnowledgeGap_organisationId_resolvedAt_idx" ON "KnowledgeGap"("organisationId", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "KnowledgeGap_organisationId_normalised_key" ON "KnowledgeGap"("organisationId", "normalised");

-- CreateIndex
CREATE INDEX "AgentHandover_organisationId_at_idx" ON "AgentHandover"("organisationId", "at");

-- CreateIndex
CREATE INDEX "AgentHandover_leadId_idx" ON "AgentHandover"("leadId");

-- CreateIndex
CREATE INDEX "Insight_opportunityId_idx" ON "Insight"("opportunityId");

-- CreateIndex
CREATE UNIQUE INDEX "Insight_organisationId_dedupeKey_key" ON "Insight"("organisationId", "dedupeKey");

-- AddForeignKey
ALTER TABLE "Insight" ADD CONSTRAINT "Insight_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallRecording" ADD CONSTRAINT "CallRecording_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CallRecording" ADD CONSTRAINT "CallRecording_engagementEventId_fkey" FOREIGN KEY ("engagementEventId") REFERENCES "EngagementEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transcript" ADD CONSTRAINT "Transcript_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Transcript" ADD CONSTRAINT "Transcript_engagementEventId_fkey" FOREIGN KEY ("engagementEventId") REFERENCES "EngagementEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationSummary" ADD CONSTRAINT "ConversationSummary_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConversationSummary" ADD CONSTRAINT "ConversationSummary_engagementEventId_fkey" FOREIGN KEY ("engagementEventId") REFERENCES "EngagementEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "KnowledgeGap" ADD CONSTRAINT "KnowledgeGap_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentHandover" ADD CONSTRAINT "AgentHandover_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AgentHandover" ADD CONSTRAINT "AgentHandover_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

