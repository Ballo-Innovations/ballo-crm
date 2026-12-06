-- CreateEnum
CREATE TYPE "Serves" AS ENUM ('ORGANISATIONS', 'PEOPLE', 'BOTH');

-- CreateEnum
CREATE TYPE "AccountKind" AS ENUM ('ORGANISATION', 'PERSON');

-- AlterTable
ALTER TABLE "Account" ADD COLUMN     "kind" "AccountKind" NOT NULL DEFAULT 'ORGANISATION';

-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "serves" "Serves" NOT NULL DEFAULT 'ORGANISATIONS';
