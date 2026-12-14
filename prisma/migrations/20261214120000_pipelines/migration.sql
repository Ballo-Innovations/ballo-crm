-- E22-05 (ADR-009): an organisation may run more than one pipeline. Stage keys stay unique
-- across an organisation's pipelines, so `Opportunity.stage` and everything keyed on it is
-- unchanged; a stage and a deal now also name their pipeline.

-- CreateTable
CREATE TABLE "Pipeline" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL DEFAULT 0,
    "wonName" TEXT,
    "lostName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Pipeline_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Pipeline_organisationId_order_idx" ON "Pipeline"("organisationId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "Pipeline_organisationId_key_key" ON "Pipeline"("organisationId", "key");

-- AddForeignKey
ALTER TABLE "Pipeline" ADD CONSTRAINT "Pipeline_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: every existing organisation gets its main pipeline, which holds the stages and
-- deals it already has.
INSERT INTO "Pipeline" ("id", "organisationId", "key", "name", "order")
SELECT gen_random_uuid()::text, o."id", 'MAIN', 'Main', 0 FROM "Organisation" o;

-- AlterTable
ALTER TABLE "Opportunity" ADD COLUMN     "pipelineKey" TEXT NOT NULL DEFAULT 'MAIN';

-- AlterTable
ALTER TABLE "PipelineStage" ADD COLUMN     "pipelineKey" TEXT NOT NULL DEFAULT 'MAIN';

-- AddForeignKey
ALTER TABLE "Opportunity" ADD CONSTRAINT "Opportunity_organisationId_pipelineKey_fkey" FOREIGN KEY ("organisationId", "pipelineKey") REFERENCES "Pipeline"("organisationId", "key") ON DELETE NO ACTION ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PipelineStage" ADD CONSTRAINT "PipelineStage_organisationId_pipelineKey_fkey" FOREIGN KEY ("organisationId", "pipelineKey") REFERENCES "Pipeline"("organisationId", "key") ON DELETE NO ACTION ON UPDATE CASCADE;

-- CreateIndex
CREATE INDEX "Opportunity_organisationId_pipelineKey_idx" ON "Opportunity"("organisationId", "pipelineKey");

-- Every new organisation starts with the main pipeline and the standard stages in it, however
-- it is created (sign-up, the platform console, seeds, tests). The pipeline goes in first: the
-- stages name it. Same stages as before (DEFAULT_STAGES in src/modules/pipeline/types.ts).
CREATE OR REPLACE FUNCTION "insert_default_stages"(org TEXT) RETURNS void AS $$
  INSERT INTO "Pipeline" ("id", "organisationId", "key", "name", "order")
  VALUES (gen_random_uuid()::text, org, 'MAIN', 'Main', 0)
  ON CONFLICT ("organisationId", "key") DO NOTHING;
  INSERT INTO "PipelineStage" ("id", "organisationId", "key", "name", "probability", "order")
  SELECT gen_random_uuid()::text, org, d.key, d.name, d.probability, d.ord
  FROM (VALUES
    ('QUALIFY', 'Qualify', 0.1::double precision, 1),
    ('DISCOVER', 'Discover', 0.25::double precision, 2),
    ('PROPOSE', 'Propose', 0.5::double precision, 3),
    ('NEGOTIATE', 'Negotiate', 0.75::double precision, 4),
    ('CLOSED_WON', 'Closed won', 1::double precision, 5),
    ('CLOSED_LOST', 'Closed lost', 0::double precision, 6)
  ) AS d(key, name, probability, ord)
  ON CONFLICT ("organisationId", "key") DO NOTHING;
$$ LANGUAGE sql;
