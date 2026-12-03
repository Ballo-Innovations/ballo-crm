-- E14-01: everything the Conversations and Follow-up epic needs, in one migration.

-- CreateEnum
CREATE TYPE "TaskKind" AS ENUM ('CALL', 'EMAIL', 'MESSAGE', 'MEETING', 'TODO');

-- CreateEnum
CREATE TYPE "TaskSource" AS ENUM ('MANUAL', 'AUTOMATION', 'SEQUENCE');

-- CreateEnum
CREATE TYPE "TemplateChannel" AS ENUM ('SMS', 'EMAIL', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "SequenceAction" AS ENUM ('SEND_TEMPLATE', 'CREATE_TASK');

-- CreateEnum
CREATE TYPE "EnrolmentStatus" AS ENUM ('ACTIVE', 'PAUSED', 'STOPPED', 'DONE');

-- CreateEnum
CREATE TYPE "SequenceEventKind" AS ENUM ('SENT', 'FAILED', 'TASK_CREATED', 'REPLIED', 'STOPPED');

-- CreateEnum
CREATE TYPE "AutomationRunStatus" AS ENUM ('OK', 'FAILED', 'SKIPPED');

-- AlterEnum
ALTER TYPE "LeadStatus" ADD VALUE 'NURTURE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "NotificationKind" ADD VALUE 'MESSAGE_RECEIVED';
ALTER TYPE "NotificationKind" ADD VALUE 'MESSAGE_FAILED';
ALTER TYPE "NotificationKind" ADD VALUE 'TASK_DUE';
ALTER TYPE "NotificationKind" ADD VALUE 'TASK_ASSIGNED';

-- AlterTable
ALTER TABLE "Membership" ADD COLUMN     "notificationsOff" "NotificationKind"[] DEFAULT ARRAY[]::"NotificationKind"[];

-- AlterTable
ALTER TABLE "Lead" ADD COLUMN     "nurtureReason" TEXT,
ADD COLUMN     "revisitAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "Task" (
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "kind" "TaskKind" NOT NULL DEFAULT 'TODO',
    "note" TEXT,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "ownerId" TEXT NOT NULL,
    "createdById" TEXT,
    "source" "TaskSource" NOT NULL DEFAULT 'MANUAL',
    "doneAt" TIMESTAMP(3),
    "dueNotifiedAt" TIMESTAMP(3),
    "leadId" TEXT,
    "opportunityId" TEXT,
    "accountId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Task_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MessageTemplate" (
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "channel" "TemplateChannel" NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "stageKey" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MessageTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Sequence" (
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Sequence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SequenceStep" (
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "id" TEXT NOT NULL,
    "sequenceId" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "waitDays" INTEGER NOT NULL DEFAULT 0,
    "action" "SequenceAction" NOT NULL,
    "templateId" TEXT,
    "taskKind" "TaskKind",
    "taskTitle" TEXT,

    CONSTRAINT "SequenceStep_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SequenceEnrolment" (
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "id" TEXT NOT NULL,
    "sequenceId" TEXT NOT NULL,
    "leadId" TEXT,
    "contactId" TEXT,
    "currentStep" INTEGER NOT NULL DEFAULT 0,
    "status" "EnrolmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "stoppedReason" TEXT,
    "nextRunAt" TIMESTAMP(3),
    "enrolledById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SequenceEnrolment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SequenceEvent" (
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "id" TEXT NOT NULL,
    "enrolmentId" TEXT NOT NULL,
    "stepOrder" INTEGER NOT NULL,
    "kind" "SequenceEventKind" NOT NULL,
    "detail" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SequenceEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRule" (
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" TEXT NOT NULL,
    "conditions" JSONB NOT NULL,
    "actions" JSONB NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AutomationRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AutomationRun" (
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "id" TEXT NOT NULL,
    "ruleId" TEXT NOT NULL,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "status" "AutomationRunStatus" NOT NULL,
    "error" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AutomationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QueueSnooze" (
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "itemKey" TEXT NOT NULL,
    "until" TIMESTAMP(3),
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QueueSnooze_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Task_organisationId_idx" ON "Task"("organisationId");

-- CreateIndex
CREATE INDEX "Task_ownerId_doneAt_dueAt_idx" ON "Task"("ownerId", "doneAt", "dueAt");

-- CreateIndex
CREATE INDEX "Task_leadId_idx" ON "Task"("leadId");

-- CreateIndex
CREATE INDEX "Task_opportunityId_idx" ON "Task"("opportunityId");

-- CreateIndex
CREATE INDEX "Task_accountId_idx" ON "Task"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "MessageTemplate_organisationId_name_key" ON "MessageTemplate"("organisationId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "Sequence_organisationId_name_key" ON "Sequence"("organisationId", "name");

-- CreateIndex
CREATE INDEX "SequenceStep_organisationId_idx" ON "SequenceStep"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "SequenceStep_sequenceId_order_key" ON "SequenceStep"("sequenceId", "order");

-- CreateIndex
CREATE INDEX "SequenceEnrolment_organisationId_idx" ON "SequenceEnrolment"("organisationId");

-- CreateIndex
CREATE INDEX "SequenceEnrolment_status_nextRunAt_idx" ON "SequenceEnrolment"("status", "nextRunAt");

-- CreateIndex
CREATE INDEX "SequenceEnrolment_leadId_idx" ON "SequenceEnrolment"("leadId");

-- CreateIndex
CREATE INDEX "SequenceEnrolment_contactId_idx" ON "SequenceEnrolment"("contactId");

-- CreateIndex
CREATE INDEX "SequenceEvent_enrolmentId_idx" ON "SequenceEvent"("enrolmentId");

-- CreateIndex
CREATE INDEX "SequenceEvent_organisationId_idx" ON "SequenceEvent"("organisationId");

-- CreateIndex
CREATE INDEX "AutomationRule_organisationId_trigger_enabled_idx" ON "AutomationRule"("organisationId", "trigger", "enabled");

-- CreateIndex
CREATE INDEX "AutomationRun_ruleId_at_idx" ON "AutomationRun"("ruleId", "at");

-- CreateIndex
CREATE INDEX "AutomationRun_organisationId_idx" ON "AutomationRun"("organisationId");

-- CreateIndex
CREATE UNIQUE INDEX "QueueSnooze_organisationId_userId_itemKey_key" ON "QueueSnooze"("organisationId", "userId", "itemKey");

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "Opportunity"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Task" ADD CONSTRAINT "Task_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MessageTemplate" ADD CONSTRAINT "MessageTemplate_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Sequence" ADD CONSTRAINT "Sequence_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SequenceStep" ADD CONSTRAINT "SequenceStep_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SequenceStep" ADD CONSTRAINT "SequenceStep_sequenceId_fkey" FOREIGN KEY ("sequenceId") REFERENCES "Sequence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SequenceStep" ADD CONSTRAINT "SequenceStep_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "MessageTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SequenceEnrolment" ADD CONSTRAINT "SequenceEnrolment_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SequenceEnrolment" ADD CONSTRAINT "SequenceEnrolment_sequenceId_fkey" FOREIGN KEY ("sequenceId") REFERENCES "Sequence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SequenceEnrolment" ADD CONSTRAINT "SequenceEnrolment_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SequenceEnrolment" ADD CONSTRAINT "SequenceEnrolment_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SequenceEvent" ADD CONSTRAINT "SequenceEvent_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SequenceEvent" ADD CONSTRAINT "SequenceEvent_enrolmentId_fkey" FOREIGN KEY ("enrolmentId") REFERENCES "SequenceEnrolment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRule" ADD CONSTRAINT "AutomationRule_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AutomationRun" ADD CONSTRAINT "AutomationRun_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "AutomationRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QueueSnooze" ADD CONSTRAINT "QueueSnooze_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A task sits on exactly one record; an enrolment is for exactly one person.
ALTER TABLE "Task" ADD CONSTRAINT "Task_one_subject_check" CHECK (num_nonnulls("leadId", "opportunityId", "accountId") = 1);
ALTER TABLE "SequenceEnrolment" ADD CONSTRAINT "SequenceEnrolment_one_person_check" CHECK (num_nonnulls("leadId", "contactId") = 1);
