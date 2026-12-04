-- Free-form pipeline stages (E12-17). The fixed Stage enum becomes a list each organisation
-- owns: PipelineStage rows (key, name, probability, order). Deals keep the same values, now as
-- text keys that point at their own organisation's row, so no deal is rewritten or lost: every
-- value the enum allowed is one of the six standard keys written for every organisation below.
-- Order matters: the rows exist before the foreign key that needs them, and the enum is dropped
-- last, once no column uses it.

-- PipelineStage: the enum column becomes the text key, with a position. "enabled" goes: a stage
-- an organisation does not use is now simply not in its list.
DROP INDEX "PipelineStage_organisationId_stage_key";
ALTER TABLE "PipelineStage" RENAME COLUMN "stage" TO "key";
ALTER TABLE "PipelineStage" ALTER COLUMN "key" TYPE TEXT USING "key"::text;
ALTER TABLE "PipelineStage" ADD COLUMN "order" INTEGER;
UPDATE "PipelineStage" SET "order" = CASE "key"
  WHEN 'QUALIFY' THEN 1
  WHEN 'DISCOVER' THEN 2
  WHEN 'PROPOSE' THEN 3
  WHEN 'NEGOTIATE' THEN 4
  WHEN 'CLOSED_WON' THEN 5
  ELSE 6
END;
ALTER TABLE "PipelineStage" ALTER COLUMN "order" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "PipelineStage_organisationId_key_key" ON "PipelineStage"("organisationId", "key");

-- CreateIndex
CREATE INDEX "PipelineStage_organisationId_order_idx" ON "PipelineStage"("organisationId", "order");

-- The standard list, written for one organisation where it has no row of that key yet. The same
-- keys, names, probabilities and order as DEFAULT_STAGES in src/modules/pipeline/types.ts (a
-- unit test holds the two together).
CREATE FUNCTION "insert_default_stages"(org TEXT) RETURNS void AS $$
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

-- Backfill: every existing organisation gets the stages it had no row for (a row used to mean
-- "changed from the default"; the ones it saved are kept as they are).
SELECT "insert_default_stages"("id") FROM "Organisation";

-- A stage an organisation had switched off leaves its list, unless a deal still sits in it
-- (saving refused to switch off a stage with open deals, so this keeps any stray deal visible).
DELETE FROM "PipelineStage" s
WHERE s."enabled" = false
  AND NOT EXISTS (
    SELECT 1 FROM "Opportunity" o
    WHERE o."organisationId" = s."organisationId" AND o."stage"::text = s."key"
  );
ALTER TABLE "PipelineStage" DROP COLUMN "enabled";

-- Every new organisation starts with the standard list too, however it is created (sign-up, the
-- platform console, seeds, tests), so a deal always has a stage to go in.
CREATE FUNCTION "organisation_default_stages"() RETURNS trigger AS $$
BEGIN
  PERFORM "insert_default_stages"(NEW."id");
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Organisation_default_stages"
  AFTER INSERT ON "Organisation"
  FOR EACH ROW EXECUTE FUNCTION "organisation_default_stages"();

-- The deal's column keeps its values, as text.
DROP INDEX "Opportunity_stage_idx";
ALTER TABLE "Opportunity" ALTER COLUMN "stage" DROP DEFAULT;
ALTER TABLE "Opportunity" ALTER COLUMN "stage" TYPE TEXT USING "stage"::text;
ALTER TABLE "Opportunity" ALTER COLUMN "stage" SET DEFAULT 'QUALIFY';

-- CreateIndex
CREATE INDEX "Opportunity_organisationId_stage_idx" ON "Opportunity"("organisationId", "stage");

-- A deal can only name a stage of its own organisation, and a stage that holds deals cannot be
-- deleted (NO ACTION: checked at the end of the statement, so deleting a whole organisation,
-- which cascades to both sides, still works).
ALTER TABLE "Opportunity" ADD CONSTRAINT "Opportunity_organisationId_stage_fkey" FOREIGN KEY ("organisationId", "stage") REFERENCES "PipelineStage"("organisationId", "key") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Stage history and stage-keyed settings keep their values as text keys too. No foreign key:
-- history (StageChange, ForecastSnapshotDeal) and discovery guides outlive a removed stage.
ALTER TABLE "DiscoveryGuide" ALTER COLUMN "stageKey" TYPE TEXT USING "stageKey"::text;
ALTER TABLE "StageChange" ALTER COLUMN "fromStage" TYPE TEXT USING "fromStage"::text;
ALTER TABLE "StageChange" ALTER COLUMN "toStage" TYPE TEXT USING "toStage"::text;
ALTER TABLE "ForecastSnapshotDeal" ALTER COLUMN "stage" TYPE TEXT USING "stage"::text;

-- Nothing uses the enum any more.
DROP TYPE "Stage";
