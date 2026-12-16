import type { SessionUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { tenantDb, type TenantDb } from "@/lib/tenant-db";

/**
 * An organisation of a test's own (ADR-005). Integration tests share one database, so each
 * builds what it needs inside its own organisation and removes it afterwards:
 *
 *   const org = await createTestOrg(TAG);
 *   const rep = await org.user("rep", "REP", "team-a");
 *   await org.db.account.create({ data: { name: "Acme", sector: "RETAIL", ownerId: rep.id } });
 *   afterAll(() => org.remove());
 *
 * `org.db` is the tenant client, so rows are stamped and filtered exactly as in the app. A test
 * that proves isolation makes a second organisation and shows it cannot see the first.
 */
export type TestOrg = {
  id: string;
  slug: string;
  db: TenantDb;
  /**
   * A member with this role and, optionally, a team named `teamName` (made on first use); the
   * returned value is what a session would carry, its `teamId` the team's real id.
   */
  user(suffix: string, role: SessionUser["role"], teamId?: string | null): Promise<SessionUser>;
  /** Deletes the organisation, everything in it, and the users this helper made for it. */
  remove(): Promise<void>;
};

// Children before parents: several relations refuse to delete a parent that is still in use.
const TENANT_TABLES = [
  "contentPlanItem",
  "contentPlan",
  "offlineSync",
  "connector",
  "inboxThread",
  "leadAlert",
  "agentHandover",
  "knowledgeGap",
  "conversationSummary",
  "transcript",
  "callRecording",
  "portalLink",
  "dataRequest",
  "customerPayment",
  "invoiceLine",
  "invoice",
  "pledge",
  "customRecord",
  "recordType",
  "pushSubscription",
  "webhookDelivery",
  "webhookEndpoint",
  "mergeLog",
  "customFieldDef",
  "territory",
  "teamMember",
  "team",
  "supportCase",
  "handoverItem",
  "handover",
  "handoverTemplate",
  "sendTimeStat",
  "campaignSend",
  "campaign",
  "segmentMember",
  "segment",
  "savedReport",
  "webVisit",
  "webVisitor",
  "syncedItem",
  "mailboxConnection",
  "forecastSnapshotDeal",
  "forecastSnapshot",
  "target",
  "stageChange",
  "messageEvent",
  "trackedLink",
  "dealRoomView",
  "dealRoomStep",
  "dealRoom",
  "leadImport",
  "publicPage",
  "booking",
  "meetingType",
  "availability",
  "bookingPage",
  "quoteApproval",
  "quoteLine",
  "quote",
  "discountLimit",
  "priceRule",
  "attachment",
  "salesAsset",
  "discoveryAnswer",
  "discoveryGuide",
  "objection",
  "opportunityCompetitor",
  "competitor",
  "productFaq",
  "learningProgress",
  "sequenceEvent",
  "sequenceEnrolment",
  "sequenceStep",
  "sequence",
  "messageTemplate",
  "automationRun",
  "automationRule",
  "queueSnooze",
  "task",
  "notification",
  "scoreHistory",
  "committeeMember",
  "signer",
  "contract",
  "contractTemplate",
  "recommendation",
  "recommendationRule",
  "insight",
  "accountPlan",
  "engagementEvent",
  "subscription",
  "opportunity",
  // After the deals that name them (E12-17).
  "pipelineStage",
  "pipeline",
  "lead",
  "contact",
  "account",
  "product",
  "auditLog",
  "apiKey",
  "integrationLog",
  "aiArtifact",
  "payment",
  "invite",
  "membership",
] as const;

type Deletable = { deleteMany(args: { where: { organisationId: string } }): Promise<unknown> };

export async function createTestOrg(tag: string, name = `${tag} Org`): Promise<TestOrg> {
  const slug = tag.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const org = await db.organisation.create({
    data: { name, slug, status: "ACTIVE", plan: "ENTERPRISE", onboardedAt: new Date() },
  });
  const userIds: string[] = [];
  return {
    id: org.id,
    slug,
    db: tenantDb(org.id),
    async user(suffix, role, teamName = null) {
      // A team is named in tests ("lusaka"); since E18-02 it is a Team row, made on first use.
      const teamId = teamName
        ? (
            await db.team.upsert({
              where: { organisationId_name: { organisationId: org.id, name: teamName } },
              update: {},
              create: { organisationId: org.id, name: teamName },
              select: { id: true },
            })
          ).id
        : null;
      const user = await db.user.create({
        data: {
          email: `${tag}-${suffix}@test.local`,
          name: `${tag} ${suffix}`,
          password: "x",
          lastOrganisationId: org.id,
          memberships: { create: { organisationId: org.id, role, teamId } },
        },
      });
      if (teamId) {
        await db.teamMember.create({ data: { organisationId: org.id, teamId, userId: user.id } });
      }
      userIds.push(user.id);
      return {
        id: user.id,
        email: user.email,
        name: user.name,
        organisationId: org.id,
        role,
        teamId,
      };
    },
    async remove() {
      for (const table of TENANT_TABLES) {
        await (db[table] as unknown as Deletable).deleteMany({
          where: { organisationId: org.id },
        });
      }
      await db.organisation.deleteMany({ where: { id: org.id } });
      // Users made through the app during the test (createUser) share the tag in their email.
      await db.user.deleteMany({
        where: { OR: [{ id: { in: userIds } }, { email: { startsWith: `${tag}-` } }] },
      });
    },
  };
}
