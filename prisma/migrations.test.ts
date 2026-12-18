import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

// E0-03: the committed migrations must build every model and enum in schema.prisma.
// This catches a schema change shipped without its migration, in CI, with no database.
// The full check against a real Postgres (empty database):
//   prisma migrate deploy
//   prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --exit-code

const dir = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const schema = readFileSync(dir("./schema.prisma"), "utf8");
const models = [...schema.matchAll(/^model (\w+) \{/gm)].map((m) => m[1]);
const enums = [...schema.matchAll(/^enum (\w+) \{/gm)].map((m) => m[1]);

function migrationsSql(): string {
  const root = dir("./migrations");
  if (!existsSync(root)) return "";
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => readFileSync(`${root}/${name}/migration.sql`, "utf8"))
    .join("\n");
}

describe("prisma migrations", () => {
  const sql = migrationsSql();

  it("reads the schema", () => {
    // 21 since Notification; 25 with multi-tenancy (ADR-005): Organisation, Membership, Invite
    // and PipelineStage; 26 with PasswordResetToken (self-service reset); 36 with the lead
    // engine (E13-02): LeadEvidence, LeadMessage, LeadIdentity, LeadSource, LeadSourceRun,
    // ChannelConnection, IntakeLink, WatchedPage, LeadProfile and DoNotContact; plus Payment, WebhookSecret and SectorOption on dev (E12-10, E12-19, E12-15); 45 with follow-up
    // (E14-01): Task, MessageTemplate, Sequence, SequenceStep, SequenceEnrolment, SequenceEvent,
    // AutomationRule, AutomationRun and QueueSnooze; 68 with quoting (E15-01): ProductFaq,
    // Competitor, OpportunityCompetitor, Objection, DiscoveryGuide, DiscoveryAnswer, SalesAsset,
    // Attachment, PriceRule, Quote, QuoteLine, QuoteApproval, DiscountLimit, BookingPage,
    // MeetingType, Availability, Booking, DealRoom, DealRoomStep, DealRoomView, TrackedLink,
    // MessageEvent and LearningProgress; 77 with capture (E17-01): StageChange, Target,
    // ForecastSnapshot, ForecastSnapshotDeal, MailboxConnection, SyncedItem, WebVisitor, WebVisit
    // and SavedReport; 86 with marketing and customer success (E19-01): Segment, SegmentMember,
    // Campaign, CampaignSend, SendTimeStat, HandoverTemplate, Handover, HandoverItem and
    // SupportCase; 94 with platform scale (E18-01): Team, TeamMember, Territory, CustomFieldDef,
    // MergeLog, WebhookEndpoint, WebhookDelivery and PushSubscription; 98 with
    // RecommendationRule (E12-20).
    // 100 with events (E21-13): Event and EventAttendance.
    // 101 with Dismissal (E21-05, E21-06).
    // 102 with PromoCode (sign-up with full access).
    // 103 with PublicPage (E21-12), 104 with LeadImport (Lead capture, Imports).
    // 107 with the organisation's own record types and pipelines (E22): RecordType, CustomRecord
    // and Pipeline; 111 with payments and invoices (E21-15, E21-16): Pledge, CustomerPayment,
    // Invoice and InvoiceLine; 112 with DataRequest (E21-22); 113 with
    // PortalLink (E21-17); 118 with the AI assistant (E16-01): CallRecording, Transcript,
    // ConversationSummary, KnowledgeGap and AgentHandover.
    // 119 with LeadAlert (E13-48); 120 with InboxThread (E14-09); 121 with Connector (E18-06).
    // 122 with OfflineSync (E21-19); 124 with Content studio's ContentPlan and ContentPlanItem.
    expect(models).toHaveLength(124);
    // 14 with NotificationKind; 16 with Plan and OrganisationStatus (ADR-005); 26 with the lead
    // engine's LeadKind, LeadLawfulBasis, LeadTriage, MessageDirection, IdentityKind,
    // LeadSourceRunStatus, ChannelProvider, ConnectionStatus, IntakeLinkKind, DoNotContactKind;
    // 33 with follow-up (E14-01): TaskKind, TaskSource, TemplateChannel, SequenceAction,
    // EnrolmentStatus, SequenceEventKind and AutomationRunStatus; 41 with quoting (E15-01):
    // SalesAssetKind, PriceRuleKind, QuoteStatus, ApprovalStatus, MeetingPlace, BookingStatus,
    // PlanSide and MessageEventKind; 44 with capture (E17-01): MailboxProvider, MailboxStatus and
    // SyncedItemKind; 51 with E19-01: SegmentKind, CampaignStatus, SendTimeMode,
    // CampaignSendStatus, HandoverStatus, CaseSeverity and CaseStatus; 54 with E18-01:
    // CustomFieldEntity, CustomFieldType and WebhookDeliveryStatus; one fewer once Stage became
    // each organisation's own list (E12-17); 57 with communications: TemplateApproval and
    // WhatsAppTemplateStatus.
    // 59 with people as customers (E21-01): Serves, AccountKind.
    // 60 with events (E21-13): AttendanceStatus.
    // 61 with public pages (E21-12): PublicPageKind.
    // 64 with payments and invoices (E21-15, E21-16): PledgeFrequency, PledgeStatus and
    // InvoiceStatus; 66 with DataRequestKind and DataRequestStatus (E21-22); 67 with
    // TranscriptSource (E16-01).
    expect(enums).toHaveLength(67);
  });

  it("are locked to PostgreSQL", () => {
    const lock = dir("./migrations/migration_lock.toml");
    expect(existsSync(lock)).toBe(true);
    expect(readFileSync(lock, "utf8")).toContain('provider = "postgresql"');
  });

  it.each(models)("create the %s table", (model) => {
    expect(sql).toContain(`CREATE TABLE "${model}"`);
  });

  it.each(enums)("create the %s enum", (name) => {
    expect(sql).toContain(`CREATE TYPE "${name}" AS ENUM`);
  });
});
