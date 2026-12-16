-- AlterTable
ALTER TABLE "Organisation" ADD COLUMN     "brandKit" JSONB;

-- CreateTable
CREATE TABLE "ContentPlan" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "goal" TEXT NOT NULL,
    "startsOn" DATE NOT NULL,
    "days" INTEGER NOT NULL,
    "channels" "TemplateChannel"[],
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContentPlan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentPlanItem" (
    "id" TEXT NOT NULL,
    "organisationId" TEXT NOT NULL DEFAULT current_setting('app.organisation_id'::text),
    "planId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "sendOn" DATE NOT NULL,
    "channel" "TemplateChannel" NOT NULL,
    "moment" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "subject" TEXT NOT NULL DEFAULT '',
    "body" TEXT NOT NULL,
    "templateId" TEXT,

    CONSTRAINT "ContentPlanItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContentPlan_organisationId_createdAt_idx" ON "ContentPlan"("organisationId", "createdAt");

-- CreateIndex
CREATE INDEX "ContentPlanItem_planId_position_idx" ON "ContentPlanItem"("planId", "position");

-- CreateIndex
CREATE INDEX "ContentPlanItem_organisationId_idx" ON "ContentPlanItem"("organisationId");

-- AddForeignKey
ALTER TABLE "ContentPlan" ADD CONSTRAINT "ContentPlan_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentPlanItem" ADD CONSTRAINT "ContentPlanItem_organisationId_fkey" FOREIGN KEY ("organisationId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentPlanItem" ADD CONSTRAINT "ContentPlanItem_planId_fkey" FOREIGN KEY ("planId") REFERENCES "ContentPlan"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentPlanItem" ADD CONSTRAINT "ContentPlanItem_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "MessageTemplate"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Row-level security: a row is visible and writable only for its own organisation.
SELECT ballocrm_enable_tenant_policy('"ContentPlan"');
SELECT ballocrm_enable_tenant_policy('"ContentPlanItem"');
