-- AlterEnum
ALTER TYPE "SequenceAction" ADD VALUE 'BRANCH';

-- AlterEnum
ALTER TYPE "SequenceEventKind" ADD VALUE 'BRANCHED';

-- AlterTable
ALTER TABLE "Sequence" ADD COLUMN     "stopOnReply" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "stopOnStage" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "trigger" TEXT NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "triggerValue" TEXT;

-- AlterTable
ALTER TABLE "SequenceStep" ADD COLUMN     "branchOn" TEXT,
ADD COLUMN     "branchToOrder" INTEGER,
ADD COLUMN     "branchValue" TEXT;

-- AlterTable
ALTER TABLE "SequenceEnrolment" ADD COLUMN     "opportunityId" TEXT,
ADD COLUMN     "repliedAt" TIMESTAMP(3),
ADD COLUMN     "stageAtEntry" TEXT;

