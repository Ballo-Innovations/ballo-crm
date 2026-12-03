-- Per-organisation sectors (E12-15). The fixed Sector enum becomes a list each organisation
-- owns: SectorOption rows (key, name, order, archived). Accounts and leads keep the same values,
-- now as text keys that point at their own organisation's row, so no data is rewritten or lost:
-- every value the enum allowed is one of the eight default keys written for every organisation
-- below. Order matters: the rows exist before the foreign keys that need them, and the enum is
-- dropped last, once no column uses it.

-- CreateTable
CREATE TABLE "SectorOption" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SectorOption_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SectorOption_organisationId_order_idx" ON "SectorOption"("organisationId", "order");

-- CreateIndex
CREATE UNIQUE INDEX "SectorOption_organisationId_key_key" ON "SectorOption"("organisationId", "key");

-- AddForeignKey
ALTER TABLE "SectorOption" ADD CONSTRAINT "SectorOption_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The standard list, written for one organisation. The same keys, names and order as
-- DEFAULT_SECTORS in src/modules/sectors/types.ts (a unit test holds the two together).
CREATE FUNCTION "insert_default_sectors"(org TEXT) RETURNS void AS $$
  INSERT INTO "SectorOption" ("id", "organisationId", "key", "name", "order")
  SELECT gen_random_uuid()::text, org, d.key, d.name, d.ord
  FROM (VALUES
    ('BANKING', 'Banking', 1),
    ('MINING', 'Mining', 2),
    ('TELECOMS', 'Telecoms', 3),
    ('GOVERNMENT', 'Government', 4),
    ('NGO', 'NGO', 5),
    ('RETAIL', 'Retail', 6),
    ('ENERGY', 'Energy', 7),
    ('EDUCATION_HEALTH', 'Education & health', 8)
  ) AS d(key, name, ord)
  ON CONFLICT ("organisationId", "key") DO NOTHING;
$$ LANGUAGE sql;

-- Backfill: every existing organisation gets the standard list.
SELECT "insert_default_sectors"("id") FROM "Organisation";

-- Every new organisation starts with it too, however it is created (sign-up, the platform
-- console, seeds, tests), so an account can always be given a sector.
CREATE FUNCTION "organisation_default_sectors"() RETURNS trigger AS $$
BEGIN
  PERFORM "insert_default_sectors"(NEW."id");
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Organisation_default_sectors"
  AFTER INSERT ON "Organisation"
  FOR EACH ROW EXECUTE FUNCTION "organisation_default_sectors"();

-- The columns keep their values, as text.
DROP INDEX "Account_sector_idx";
ALTER TABLE "Account" ALTER COLUMN "sector" TYPE TEXT USING "sector"::text;
ALTER TABLE "Lead" ALTER COLUMN "sector" TYPE TEXT USING "sector"::text;
ALTER TABLE "LeadProfile" ALTER COLUMN "sectors" TYPE TEXT[] USING "sectors"::text[];
ALTER TABLE "LeadProfile" ALTER COLUMN "excludedSectors" TYPE TEXT[] USING "excludedSectors"::text[];

-- CreateIndex
CREATE INDEX "Account_organisationId_sector_idx" ON "Account"("organisationId", "sector");

-- CreateIndex
CREATE INDEX "Lead_organisationId_sector_idx" ON "Lead"("organisationId", "sector");

-- An account or lead can only name a sector of its own organisation, and a sector that is in
-- use cannot be deleted (NO ACTION: checked at the end of the statement, so deleting a whole
-- organisation, which cascades to both sides, still works).
ALTER TABLE "Account" ADD CONSTRAINT "Account_organisationId_sector_fkey" FOREIGN KEY ("organisationId", "sector") REFERENCES "SectorOption"("organisationId", "key") ON DELETE NO ACTION ON UPDATE CASCADE;

ALTER TABLE "Lead" ADD CONSTRAINT "Lead_organisationId_sector_fkey" FOREIGN KEY ("organisationId", "sector") REFERENCES "SectorOption"("organisationId", "key") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Nothing uses the enum any more.
DROP TYPE "Sector";
