-- Per-organisation recommendation rules (E12-20). The cross-sell rules were one table in code,
-- so every organisation got the telecom rules. Now each organisation keeps its own rows, naming
-- its own product codes and sector keys. A new organisation starts with none (onboarding drafts
-- some for the admin to confirm, or an admin adds them in Settings).

-- CreateTable
CREATE TABLE "RecommendationRule" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "number" INTEGER NOT NULL,
    "has" TEXT[],
    "hasCategory" TEXT,
    "sectors" TEXT[],
    "minSites" INTEGER,
    "peerAdoptionAbove" DOUBLE PRECISION,
    "recommend" TEXT NOT NULL,
    "probability" DOUBLE PRECISION NOT NULL,
    "reason" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecommendationRule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "RecommendationRule_organisationId_number_key" ON "RecommendationRule"("organisationId", "number");

-- AddForeignKey
ALTER TABLE "RecommendationRule" ADD CONSTRAINT "RecommendationRule_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: the spec's six rules (DEFAULT_RULES in src/modules/intelligence/recommender/service.ts;
-- a unit test holds the two together), for every organisation that has what each rule names.
-- A rule is copied only when the organisation has every product it names; rule 3 keeps the
-- sectors the organisation has; rule 5 needs a product in the Connectivity category; rule 6,
-- which names no product, goes to every organisation with at least one product.
INSERT INTO "RecommendationRule"
  ("id", "organisationId", "number", "has", "hasCategory", "sectors", "minSites",
   "peerAdoptionAbove", "recommend", "probability", "reason", "updatedAt")
SELECT gen_random_uuid()::text, o."id", d.num, d.has, d.cat,
  ARRAY(
    SELECT s."key" FROM "SectorOption" s
    WHERE s."organisationId" = o."id" AND s."key" = ANY(d.sectors)
    ORDER BY array_position(d.sectors, s."key")
  ),
  d.sites, d.peers, d.rec, d.p, d.reason, CURRENT_TIMESTAMP
FROM "Organisation" o
CROSS JOIN (VALUES
  (1, ARRAY['COLO']::TEXT[], NULL::TEXT, ARRAY[]::TEXT[], NULL::INTEGER, NULL::DOUBLE PRECISION, 'DRAAS', 0.55::DOUBLE PRECISION, 'Colocation customers without disaster recovery'),
  (2, ARRAY['CLOUD']::TEXT[], NULL, ARRAY[]::TEXT[], NULL, NULL, 'BACKUP', 0.6, 'Cloud compute without backup'),
  (3, ARRAY['FIB']::TEXT[], NULL, ARRAY['BANKING', 'GOVERNMENT']::TEXT[], NULL, NULL, 'MSEC', 0.5, 'Regulated sector on fibre without managed security'),
  (4, ARRAY['FIB']::TEXT[], NULL, ARRAY[]::TEXT[], 3, NULL, 'MPLS', 0.45, 'Multi-site customer without private WAN'),
  (5, ARRAY[]::TEXT[], 'Connectivity', ARRAY[]::TEXT[], NULL, NULL, 'VOICE', 0.35, 'Connectivity customer without voice'),
  (6, ARRAY[]::TEXT[], NULL, ARRAY[]::TEXT[], NULL, 0.6, '*', 0.4, 'Sector peers have adopted this product')
) AS d(num, has, cat, sectors, sites, peers, rec, p, reason)
WHERE EXISTS (SELECT 1 FROM "Product" p WHERE p."organisationId" = o."id")
  -- Every product the rule names.
  AND NOT EXISTS (
    SELECT 1
    FROM unnest(d.has || CASE WHEN d.rec = '*' THEN ARRAY[]::TEXT[] ELSE ARRAY[d.rec] END) AS c(code)
    WHERE NOT EXISTS (
      SELECT 1 FROM "Product" p WHERE p."organisationId" = o."id" AND p."code" = c.code
    )
  )
  -- A product in the category it names.
  AND (d.cat IS NULL OR EXISTS (
    SELECT 1 FROM "Product" p WHERE p."organisationId" = o."id" AND p."category" = d.cat
  ))
  -- At least one of the sectors it names.
  AND (cardinality(d.sectors) = 0 OR EXISTS (
    SELECT 1 FROM "SectorOption" s WHERE s."organisationId" = o."id" AND s."key" = ANY(d.sectors)
  ));
