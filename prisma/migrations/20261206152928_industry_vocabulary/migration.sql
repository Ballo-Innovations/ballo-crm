-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "disabledFeatures" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "industryPack" TEXT NOT NULL DEFAULT 'b2b',
ADD COLUMN     "vocabulary" JSONB;
