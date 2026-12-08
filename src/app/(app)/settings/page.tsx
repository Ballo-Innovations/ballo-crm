import { dashboardKpisFor, ownFigureOptions } from "@/modules/dashboards/kpi-settings";
import { DashboardTab } from "./dashboard-tab";
import { FormsTab, type FormsTabView } from "./forms-tab";
import { listPublicPages } from "@/modules/publicpages/queries";
import { getCurrentOrganisation } from "@/modules/organisations/queries";
import { appUrl } from "@/modules/contracts/links";
import { formatterFor } from "@/lib/organisation";
import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { forbidden } from "next/navigation";

import { AutomationsManager } from "@/components/automation/automations-manager";
import { CustomFieldsTab } from "@/components/customfields/custom-fields-tab";
import { DuplicatesTab } from "@/components/duplicates/duplicates-tab";
import { HandoverTemplates } from "@/components/handover/handover-templates";
import { TemplatesManager } from "@/components/templates/templates-manager";
import { WebhooksTab } from "@/components/webhooks/webhooks-tab";
import { getSessionUser, type SessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { cn } from "@/lib/utils";
import { getBilling } from "@/modules/billing/queries";
import {
  listAccountsForPrivacy,
  listApiKeys,
  listAudit,
  listProducts,
  listUsers,
} from "@/modules/cims/queries";
import { parseAuditParams } from "@/modules/cims/service";
import { listWebhookSecrets } from "@/modules/integrations/webhook-secrets/queries";
import { getLeadSourcesView, listSourceRuns } from "@/modules/leadgen/queries";
import { listIntakeLinks } from "@/modules/leadgen/links/queries";
import { listLeadOwnerOptions } from "@/modules/pipeline/queries";
import { listLeadWebhooks } from "@/modules/leadgen/webhooks/queries";
import { getOrganisationSettings, listInvites } from "@/modules/organisations/queries";
import { getRuleOptions, listRules } from "@/modules/automation/queries";
import { listCustomFields } from "@/modules/customfields/queries";
import { CF_ENTITIES, CF_ENTITY_PARAM } from "@/modules/customfields/types";
import { listDuplicates } from "@/modules/duplicates/queries";
import { listHandoverTemplates } from "@/modules/handover/queries";
import { getLeadProfileView } from "@/modules/lead-profile/queries";
import { getStageSettings } from "@/modules/pipeline/queries";
import { getRetention, listDoNotContact } from "@/modules/privacy/queries";
import { getSectorSettings } from "@/modules/sectors/queries";
import { listTemplates } from "@/modules/templates/queries";
import { listWebhookEndpoints } from "@/modules/webhooks/queries";

import { getEmailTemplates, listTemplateRows } from "@/modules/contracts/queries";
import { getRuleSettings } from "@/modules/intelligence/rules/queries";
import { getIndustrySettings } from "@/modules/industry/queries";

import { ApiDocsTab } from "./api-docs-tab";
import { getCommsRules } from "@/modules/campaigns/settings";

import { CommsTab } from "./comms-tab";
import { ContractsTab } from "./contracts-tab";
import { ApiKeysTab } from "./api-keys-tab";
import { DoNotContactLoading, DoNotContactTab } from "./do-not-contact-tab";
import { AuditTab } from "./audit-tab";
import { BillingTab } from "./billing-tab";
import { IndustryLoading, IndustryTab } from "./industry-tab";
import { IntegrationsTab } from "./integrations-tab";
import { LeadProfileLoading, LeadProfileTab } from "./lead-profile-tab";
import { LeadSourcesLoading, LeadSourcesTab } from "./lead-sources-tab";
import { LeadWebhooksLoading, LeadWebhooksSection } from "./lead-webhooks-section";
import { OrganisationLoading, OrganisationTab } from "./organisation-tab";
import { PartnersLoading, PartnersTab } from "./partners-tab";
import { PrivacyTab } from "./privacy-tab";
import { ProductsTab } from "./products-tab";
import { RulesLoading, RulesTab } from "./rules-tab";
import { SectorsLoading, SectorsTab } from "./sectors-tab";
import { DiscountLimits } from "@/components/quotes/discount-limits";
import { getDiscountLimits } from "@/modules/quotes/queries";
import { StagesLoading, StagesTab } from "./stages-tab";
import { UsersTab } from "./users-tab";
import { SettingsPagePicker } from "./settings-page-picker";
import { WebhookSecretsLoading, WebhookSecretsSection } from "./webhook-secrets-section";

export const metadata: Metadata = { title: "Settings" };

/** Settings pages in five groups (decided 2026-12-07, option B in settings-nav-options.html). */
type SettingsGroup = { key: string; label: string; tabs: { key: string; label: string }[] };

const GROUPS: SettingsGroup[] = [
  {
    key: "workspace",
    label: "Workspace",
    tabs: [
      { key: "users", label: "Users & Roles" },
      { key: "organisation", label: "Organisation" },
      { key: "industry", label: "Industry & wording" },
      { key: "dashboard", label: "Dashboard" },
      { key: "billing", label: "Billing" },
      { key: "audit", label: "Audit log" },
      { key: "privacy", label: "Data protection" },
    ],
  },
  {
    key: "selling",
    label: "Selling",
    tabs: [
      { key: "stages", label: "Pipeline stages" },
      { key: "products", label: "Products" },
      { key: "sectors", label: "Sectors" },
      { key: "fields", label: "Custom fields" },
      { key: "rules", label: "Recommendations" },
      { key: "contracts", label: "Contracts" },
    ],
  },
  {
    key: "leads",
    label: "Leads",
    tabs: [
      { key: "lead-profile", label: "Lead profile" },
      { key: "lead-sources", label: "Lead sources" },
      { key: "forms", label: "Forms & booking" },
      { key: "partners", label: "Partners" },
      { key: "duplicates", label: "Duplicates" },
      { key: "handover", label: "Handover" },
    ],
  },
  {
    key: "messaging",
    label: "Messaging",
    tabs: [
      { key: "comms", label: "Messaging rules" },
      { key: "templates", label: "Templates" },
      { key: "automations", label: "Automations" },
      { key: "dnc", label: "Do not contact" },
    ],
  },
  {
    key: "connections",
    label: "Connections",
    tabs: [
      { key: "integrations", label: "Integrations" },
      { key: "webhooks", label: "Webhooks" },
      { key: "keys", label: "API keys" },
      { key: "api", label: "API docs" },
    ],
  },
];

const TABS = GROUPS.flatMap((g) => g.tabs);
const tabHref = (key: string) => (key === "users" ? "/settings" : `/settings?tab=${key}`);

/** Settings holds users, the audit log and API keys: admins only (security doc, TC-02). */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user || !can(user, "admin.manage")) forbidden();
  const raw = await searchParams;
  const tab = TABS.find((t) => t.key === raw.tab)?.key ?? "users";
  const group = GROUPS.find((g) => g.tabs.some((t) => t.key === tab)) ?? GROUPS[0];

  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Settings</h1>
      <nav aria-label="Settings groups" className="flex shrink-0 gap-1.5 overflow-x-auto">
        {GROUPS.map((g) => (
          <Link
            key={g.key}
            href={tabHref(g.tabs[0].key)}
            aria-current={g.key === group.key ? "true" : undefined}
            className={cn(
              "rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap transition-colors",
              g.key === group.key ? "bg-ink text-shell" : "bg-card hover:bg-soft",
            )}
          >
            {g.label}
          </Link>
        ))}
      </nav>
      <div className="sm:bg-card sm:rounded-card shrink-0 overflow-hidden">
        <nav
          aria-label={`${group.label} pages`}
          className="hidden gap-6 overflow-x-auto px-6 sm:flex"
        >
          {group.tabs.map((t) => (
            <Link
              key={t.key}
              href={tabHref(t.key)}
              aria-current={tab === t.key ? "page" : undefined}
              className={cn(
                "border-b-2 pt-4 pb-3.5 text-[15px] whitespace-nowrap transition-colors",
                tab === t.key
                  ? "border-ink text-ink font-semibold"
                  : "text-mute hover:text-ink border-transparent",
              )}
            >
              {t.label}
            </Link>
          ))}
        </nav>
        <div className="sm:hidden">
          <SettingsPagePicker
            label={`${group.label} pages`}
            value={tab}
            options={group.tabs.map((t) => ({
              value: t.key,
              label: t.label,
              href: tabHref(t.key),
            }))}
          />
        </div>
      </div>
      <Suspense>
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
              </>
            }
          />
        ) : tab === "forms" ? (
          <FormsTab view={await formsView(user).catch(() => "error" as const)} />
        ) : tab === "dashboard" ? (
          <DashboardTab
            kpis={await dashboardKpisFor(user.organisationId).catch(() => "error" as const)}
            own={await ownFigureOptions(user.organisationId).catch(() => [])}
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
            <LeadSourcesSection
              user={user}
              open={typeof raw.open === "string" && raw.open ? raw.open : null}
            />
          </Suspense>
        ) : tab === "partners" ? (
          <Suspense fallback={<PartnersLoading />}>
            <PartnersSection user={user} />
          </Suspense>
        ) : tab === "stages" ? (
          <Suspense fallback={<StagesLoading />}>
            <StagesSection user={user} />
          </Suspense>
        ) : tab === "sectors" ? (
          <Suspense fallback={<SectorsLoading />}>
            <SectorsSection user={user} />
          </Suspense>
        ) : tab === "automations" ? (
          <AutomationsManager
            rules={await listRules(user).catch(() => "error" as const)}
            options={await getRuleOptions(user).catch(() => ({ owners: [], templates: [] }))}
          />
        ) : tab === "fields" ? (
          <CustomFieldsTab
            view={await listCustomFields(
              user,
              CF_ENTITIES.find((e) => CF_ENTITY_PARAM[e] === raw.ft) ?? "LEAD",
            ).catch(() => "error" as const)}
          />
        ) : tab === "duplicates" ? (
          <DuplicatesTab
            view={await listDuplicates(
              user,
              raw.dt === "contacts" ? "CONTACT" : raw.dt === "accounts" ? "ACCOUNT" : "LEAD",
            ).catch(() => "error" as const)}
          />
        ) : tab === "handover" ? (
          <HandoverTemplates
            view={await listHandoverTemplates(user).catch(() => "error" as const)}
          />
        ) : tab === "templates" ? (
          <TemplatesManager templates={await listTemplates(user).catch(() => "error" as const)} />
        ) : tab === "contracts" ? (
          <ContractsTab
            templates={await listTemplateRows(user).catch(() => "error" as const)}
            emails={await getEmailTemplates(user).catch(() => "error" as const)}
          />
        ) : tab === "lead-profile" ? (
          <Suspense fallback={<LeadProfileLoading />}>
            <LeadProfileSection user={user} />
          </Suspense>
        ) : tab === "rules" ? (
          <Suspense fallback={<RulesLoading />}>
            <RulesSection user={user} />
          </Suspense>
        ) : tab === "products" ? (
          <>
            <ProductsTab products={await listProducts(user).catch(() => "error" as const)} />
            <DiscountLimits limits={await getDiscountLimits(user).catch(() => "error" as const)} />
          </>
        ) : tab === "dnc" ? (
          <Suspense fallback={<DoNotContactLoading />}>
            <DoNotContactSection user={user} />
          </Suspense>
        ) : tab === "comms" ? (
          <CommsTab rules={await getCommsRules(user).catch(() => "error" as const)} />
        ) : tab === "webhooks" ? (
          <WebhooksTab view={await listWebhookEndpoints(user).catch(() => "error" as const)} />
        ) : tab === "api" ? (
          <ApiDocsTab />
        ) : tab === "privacy" ? (
          <PrivacyTab accounts={await listAccountsForPrivacy(user)} />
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
          />
        )}
      </Suspense>
    </>
  );
}

/** The lead webhooks and connected channels (E13-05), streamed in like the secrets. */
async function LeadWebhooksServer({ user }: { user: SessionUser }) {
  return <LeadWebhooksSection data={await listLeadWebhooks(user).catch(() => "error" as const)} />;
}

/** Read inside its own boundary, so the Integrations tab shows at once and the secrets stream in. */
async function WebhookSecretsServer({ user }: { user: SessionUser }) {
  return (
    <WebhookSecretsSection data={await listWebhookSecrets(user).catch(() => "error" as const)} />
  );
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
async function StagesSection({ user }: { user: SessionUser }) {
  return <StagesTab view={await getStageSettings(user).catch(() => "error" as const)} />;
}

/** E13-09: the sources, and the open one's run history, inside their own loading boundary. */
async function LeadSourcesSection({ user, open }: { user: SessionUser; open: string | null }) {
  const [view, runs] = await Promise.all([
    getLeadSourcesView(user).catch(() => "error" as const),
    open ? listSourceRuns(user, open).catch(() => "error" as const) : null,
  ]);
  return <LeadSourcesTab view={view} runs={runs} />;
}

/** E13-19: the partners' referral links and what each brought in, in their own boundary. */
async function PartnersSection({ user }: { user: SessionUser }) {
  const [rows, owners] = await Promise.all([
    listIntakeLinks(user, ["PARTNER"]).catch(() => "error" as const),
    listLeadOwnerOptions(user).catch(() => []),
  ]);
  return <PartnersTab rows={rows} owners={owners} base={appUrl()} />;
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

/** E21-12: the Forms and booking tab's data, with times in the organisation's zone. */
async function formsView(user: SessionUser): Promise<FormsTabView> {
  const [list, org, fmt] = await Promise.all([
    listPublicPages(user),
    getCurrentOrganisation(user),
    formatterFor(user.organisationId),
  ]);
  return {
    pages: list.pages.map((p) => ({
      id: p.id,
      kind: p.kind,
      slug: p.slug,
      title: p.title,
      intro: p.intro,
      fields: p.fields,
      consentText: p.consentText,
      thankYou: p.thankYou,
      active: p.active,
      minutes: p.minutes,
      ownerIds: p.ownerIds,
      weekdays: p.weekdays,
      startMinute: p.startMinute,
      endMinute: p.endMinute,
      submissions: p.submissions,
    })),
    owners: list.owners,
    bookings: list.bookings.map((b) => ({
      id: b.id,
      when: fmt.dateTime(b.startsAt),
      name: b.name,
      email: b.email,
      host: b.host,
    })),
    base: `${appUrl()}/f/${org?.slug ?? ""}`,
  };
}
