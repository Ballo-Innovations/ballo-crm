-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "dashboardKpis" TEXT[] DEFAULT ARRAY[]::TEXT[];
