/** One Settings page's content, shared by /settings and the gear on each page (page-settings). */
import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { forbidden, redirect } from "next/navigation";

import { CustomFieldsTab } from "@/components/customfields/custom-fields-tab";
import { RecordTypesLoading, RecordTypesTab } from "@/components/recordtypes/record-types-tab";
import { HandoverTemplates } from "@/components/handover/handover-templates";
import { WebhooksTab } from "@/components/webhooks/webhooks-tab";
import { getSessionUser, type SessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { getBilling } from "@/modules/billing/queries";
import { listAccountsForPrivacy, listApiKeys, listAudit, listUsers } from "@/modules/cims/queries";
import { parseAuditParams } from "@/modules/cims/service";
import { getConnectors } from "@/modules/connectors/queries";
import { listWebhookSecrets } from "@/modules/integrations/webhook-secrets/queries";
import { getLeadSourcesView, listSourceRuns } from "@/modules/leadgen/queries";
import { listLeadWebhooks } from "@/modules/leadgen/webhooks/queries";
import { getOrganisationSettings, listInvites } from "@/modules/organisations/queries";
import { listCustomFields } from "@/modules/customfields/queries";
import { getRecordTypeSettings } from "@/modules/recordtypes/queries";
import { CF_ENTITIES, CF_ENTITY_PARAM } from "@/modules/customfields/types";
import { listHandoverTemplates } from "@/modules/handover/queries";
import { getLeadProfileView } from "@/modules/lead-profile/queries";
import { getStageSettings } from "@/modules/pipeline/queries";
import { getRetention, listDataRequests, listDoNotContact } from "@/modules/privacy/queries";
import { getSectorSettings } from "@/modules/sectors/queries";
import { getTeamsSettings, listTeamOptions } from "@/modules/teams/queries";
import { listWebhookEndpoints } from "@/modules/webhooks/queries";

import { getRuleSettings } from "@/modules/intelligence/rules/queries";
import { getIndustrySettings } from "@/modules/industry/queries";

import { ApiDocsTab } from "./api-docs-tab";
import { getCommsRules } from "@/modules/campaigns/settings";
import { getBotSettings } from "@/modules/whatsapp/bot-store";
import { getWhatsAppView } from "@/modules/whatsapp/store";

import { CommsTab } from "./comms-tab";
import { SendingDomainsSection } from "./sending-domains-section";
import { ApiKeysTab } from "./api-keys-tab";
import { DoNotContactLoading, DoNotContactTab } from "./do-not-contact-tab";
import { AuditTab } from "./audit-tab";
import { BillingTab } from "./billing-tab";
import { IndustryLoading, IndustryTab } from "./industry-tab";
import { ConnectorsLoading, ConnectorsSection } from "./connectors-section";
import { IntegrationsTab } from "./integrations-tab";
import { getBotAdminView } from "@/modules/leadbot/queries";
import { getSendingDomains } from "@/modules/mailsync/dns";
import { getSiteTracking } from "@/modules/sitevisits/queries";
import { getRecordingSettings } from "@/modules/conversations/queries";
import { LeadBotSection } from "./lead-bot-section";
import { SiteTrackingSection } from "./site-tracking-section";
import { LeadProfileLoading, LeadProfileTab } from "./lead-profile-tab";
import { LeadSourcesLoading, LeadSourcesTab } from "./lead-sources-tab";
import { LeadWebhooksLoading, LeadWebhooksSection } from "./lead-webhooks-section";
import { OrganisationLoading, OrganisationTab } from "./organisation-tab";
import { PrivacyTab } from "./privacy-tab";
import { RulesLoading, RulesTab } from "./rules-tab";
import { SectorsLoading, SectorsTab } from "./sectors-tab";
import { StagesLoading, StagesTab } from "./stages-tab";
import { TeamsLoading, TeamsTab } from "./teams-tab";
import { UsersTab } from "./users-tab";
import { WhatsAppBotSection } from "./whatsapp-bot-section";
import { WhatsAppLoading, WhatsAppTab } from "./whatsapp-tab";
import { SettingsPagePicker } from "./settings-page-picker";
import { WebhookSecretsLoading, WebhookSecretsSection } from "./webhook-secrets-section";

export type SettingsRaw = Record<string, string | string[] | undefined>;

/** The content of one settings page. `inPage`: shown from another page's gear, where ?open= is that page's record. */
/** The lead source whose runs are shown: ?open= on /settings, ?source= in a page's dialog. */
const openSource = (raw: SettingsRaw, inPage: boolean) => {
  const v = raw[inPage ? "source" : "open"];
  return typeof v === "string" && v ? v : null;
};

export async function SettingsContent({
  user,
  tab,
  raw,
  inPage = false,
}: {
  user: SessionUser;
  tab: string;
  raw: SettingsRaw;
  inPage?: boolean;
}) {
  return (
    <>
      {tab === "billing" ? (
        <BillingTab view={await getBilling(user).catch(() => "error" as const)} />
      ) : tab === "integrations" ? (
        <IntegrationsTab
          webhooks={
            <>
              <Suspense fallback={<WebhookSecretsLoading />}>
                <WebhookSecretsServer user={user} />
              </Suspense>
              <Suspense fallback={<LeadWebhooksLoading />}>
                <LeadWebhooksServer user={user} />
              </Suspense>
              <Suspense fallback={<ConnectorsLoading />}>
                <ConnectorsServer user={user} />
              </Suspense>
            </>
          }
        />
      ) : tab === "industry" ? (
        <Suspense fallback={<IndustryLoading />}>
          <IndustrySection user={user} />
        </Suspense>
      ) : tab === "organisation" ? (
        <Suspense fallback={<OrganisationLoading />}>
          <OrganisationSection user={user} />
        </Suspense>
      ) : tab === "lead-sources" ? (
        <Suspense fallback={<LeadSourcesLoading />}>
          <LeadSourcesSection user={user} open={openSource(raw, inPage)} />
        </Suspense>
      ) : tab === "stages" ? (
        <Suspense fallback={<StagesLoading />}>
          <StagesSection user={user} pipeline={typeof raw.pl === "string" ? raw.pl : undefined} />
        </Suspense>
      ) : tab === "teams" ? (
        <Suspense fallback={<TeamsLoading />}>
          <TeamsSection user={user} />
        </Suspense>
      ) : tab === "sectors" ? (
        <Suspense fallback={<SectorsLoading />}>
          <SectorsSection user={user} />
        </Suspense>
      ) : tab === "fields" ? (
        <CustomFieldsTab
          view={await listCustomFields(
            user,
            CF_ENTITIES.find((e) => CF_ENTITY_PARAM[e] === raw.ft) ?? "LEAD",
          ).catch(() => "error" as const)}
        />
      ) : tab === "record-types" ? (
        <Suspense fallback={<RecordTypesLoading />}>
          <RecordTypesSection user={user} />
        </Suspense>
      ) : tab === "handover" ? (
        <HandoverTemplates view={await listHandoverTemplates(user).catch(() => "error" as const)} />
      ) : tab === "lead-profile" ? (
        <Suspense fallback={<LeadProfileLoading />}>
          <LeadProfileSection user={user} />
        </Suspense>
      ) : tab === "rules" ? (
        <Suspense fallback={<RulesLoading />}>
          <RulesSection user={user} />
        </Suspense>
      ) : tab === "dnc" ? (
        <Suspense fallback={<DoNotContactLoading />}>
          <DoNotContactSection user={user} />
        </Suspense>
      ) : tab === "whatsapp" ? (
        <Suspense fallback={<WhatsAppLoading />}>
          <WhatsAppSection user={user} />
        </Suspense>
      ) : tab === "comms" ? (
        <>
          <CommsTab rules={await getCommsRules(user).catch(() => "error" as const)} />
          <SendingDomainsSection
            domains={await getSendingDomains(user).catch(() => "error" as const)}
          />
        </>
      ) : tab === "webhooks" ? (
        <WebhooksTab view={await listWebhookEndpoints(user).catch(() => "error" as const)} />
      ) : tab === "api" ? (
        <ApiDocsTab />
      ) : tab === "privacy" ? (
        <PrivacyTab
          accounts={await listAccountsForPrivacy(user)}
          requests={await listDataRequests(user).catch(() => "error" as const)}
          recording={await getRecordingSettings(user).catch(() => "error" as const)}
        />
      ) : tab === "keys" ? (
        <ApiKeysTab
          keys={await listApiKeys(user).catch(() => "error" as const)}
          users={(await listUsers(user).catch(() => [])).filter((u) => u.active)}
          meId={user.id}
        />
      ) : tab === "audit" ? (
        <AuditTab
          params={parseAuditParams(raw)}
          result={await listAudit(user, parseAuditParams(raw)).catch(() => "error" as const)}
        />
      ) : (
        <UsersTab
          users={await listUsers(user).catch(() => "error" as const)}
          invites={await listInvites(user).catch(() => "error" as const)}
          meId={user.id}
          teamNames={(await listTeamOptions(user).catch(() => [])).map((t) => t.name)}
        />
      )}
    </>
  );
}

/** The lead webhooks and connected channels (E13-05), streamed in like the secrets. */
async function LeadWebhooksServer({ user }: { user: SessionUser }) {
  return <LeadWebhooksSection data={await listLeadWebhooks(user).catch(() => "error" as const)} />;
}

/** E18-06: team chat and accounting, read inside their own loading boundary. */
async function ConnectorsServer({ user }: { user: SessionUser }) {
  return <ConnectorsSection view={await getConnectors(user).catch(() => "error" as const)} />;
}

/** Read inside its own boundary, so the Integrations tab shows at once and the secrets stream in. */
async function WebhookSecretsServer({ user }: { user: SessionUser }) {
  return (
    <WebhookSecretsSection data={await listWebhookSecrets(user).catch(() => "error" as const)} />
  );
}

/** E18-02: teams and territories, read inside their own loading boundary. */
async function TeamsSection({ user }: { user: SessionUser }) {
  return <TeamsTab view={await getTeamsSettings(user).catch(() => "error" as const)} />;
}

/** E22-02: the organisation's own record types, read inside their own loading boundary. */
async function RecordTypesSection({ user }: { user: SessionUser }) {
  return <RecordTypesTab view={await getRecordTypeSettings(user).catch(() => "error" as const)} />;
}

/** Read inside its own boundary, so the tab shows its loading state while the sectors load. */
async function SectorsSection({ user }: { user: SessionUser }) {
  return <SectorsTab sectors={await getSectorSettings(user).catch(() => "error" as const)} />;
}

/** E12-16: the currency and time zone, read inside their own loading boundary. */
/** E20-07: the industry pack, words and features, read inside their own loading boundary. */
async function IndustrySection({ user }: { user: SessionUser }) {
  return (
    <IndustryTab
      settings={await getIndustrySettings(user.organisationId).catch(() => "error" as const)}
    />
  );
}

async function OrganisationSection({ user }: { user: SessionUser }) {
  return (
    <OrganisationTab settings={await getOrganisationSettings(user).catch(() => "error" as const)} />
  );
}

/** E12-20: the organisation's own recommendation rules, read inside their own loading boundary. */
async function RulesSection({ user }: { user: SessionUser }) {
  return <RulesTab view={await getRuleSettings(user).catch(() => "error" as const)} />;
}

/** Read inside its own boundary, so the tab shows its loading state while the stages load. */
async function StagesSection({ user, pipeline }: { user: SessionUser; pipeline?: string }) {
  return <StagesTab view={await getStageSettings(user, pipeline).catch(() => "error" as const)} />;
}

/** E13-09: the sources, and the open one's run history, inside their own loading boundary. */
async function LeadSourcesSection({ user, open }: { user: SessionUser; open: string | null }) {
  const [view, runs] = await Promise.all([
    getLeadSourcesView(user).catch(() => "error" as const),
    open ? listSourceRuns(user, open).catch(() => "error" as const) : null,
  ]);
  return (
    <>
      <LeadSourcesTab view={view} runs={runs} />
      <LeadBotSection view={await getBotAdminView(user).catch(() => "error" as const)} />
      <SiteTrackingSection view={await getSiteTracking(user).catch(() => "error" as const)} />
    </>
  );
}

/** E13-46: the list and the retention periods, read inside their own loading boundary. */
async function DoNotContactSection({ user }: { user: SessionUser }) {
  const [rows, retention] = await Promise.all([
    listDoNotContact(user).catch(() => "error" as const),
    getRetention(user).catch(() => "error" as const),
  ]);
  return <DoNotContactTab rows={rows} retention={retention} />;
}

/** Read inside its own boundary, so the tab shows its loading state while the profile loads. */
async function LeadProfileSection({ user }: { user: SessionUser }) {
  return <LeadProfileTab view={await getLeadProfileView(user).catch(() => "error" as const)} />;
}

/** Read inside its own boundary, so the tab shows its loading state while the number loads. */
async function WhatsAppSection({ user }: { user: SessionUser }) {
  const [view, bot] = await Promise.all([
    getWhatsAppView(user).catch(() => "error" as const),
    getBotSettings(user).catch(() => null),
  ]);
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <WhatsAppTab view={view} />
      {bot && <WhatsAppBotSection view={bot} />}
    </div>
  );
}
