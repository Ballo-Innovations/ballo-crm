"use client";

import { useFeature, useVocabulary } from "@/components/industry/industry-provider";
import { word } from "@/modules/industry/service";
import { CustomFieldValues } from "@/components/customfields/custom-field-values";
import { Term } from "@/components/shared/term";
import { useState } from "react";
import Link from "next/link";
import { Pencil } from "lucide-react";

import { cn } from "@/lib/utils";
import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { EmptyState, ErrorState, GhostRows } from "@/components/shared/page-states";
import { GradeBadge, Pill } from "@/components/shared/pills";
import { CasesTab } from "@/components/cases/cases-tab";
import { FilesPanel } from "@/components/files/files-panel";
import { PortalPanel } from "@/components/portal/portal-panel";
import { LinkedRecordsPanel } from "@/components/recordtypes/linked-records-panel";
import { HandoverPanel } from "@/components/handover/handover-panel";
import { openCasesLabel } from "@/modules/cases/service";
import { SEVERITY_LABEL, type SeverityCount } from "@/modules/cases/types";
import { CapturePanel } from "@/components/capture/capture-panel";
import { ConversationsPanel } from "@/components/conversations/conversations-panel";
import { NextActionCard } from "@/components/nextaction/next-action-card";
import { TasksPanel } from "@/components/tasks/tasks-panel";
import { VisitsPanel } from "@/components/sitevisits/visits-panel";
import { useFormat } from "@/components/shared/organisation-locale";
import { formatHealth } from "@/modules/accounts/service";
import type { AccountDeal, RecommendationCard } from "@/modules/intelligence/types";
import { useStageConfig } from "@/components/pipeline/stage-settings";
import { stageLabels } from "@/modules/pipeline/service";
import { type AccountEditFields, type AccountOverview } from "@/modules/accounts/types";

import { AccountForm } from "./account-form";

import { ContactsTab, type ContactsState } from "./contacts-tab";
import { ServicesTab, type ServicesState } from "./services-tab";
import { TimelineTab, type TimelineState } from "./timeline-tab";

/** What the page loaded for `?open=`: the account, null (missing or not visible), or an error. */
export type OverviewState = AccountOverview | null | "error";

export {
  ACCOUNT_SECTIONS as SECTIONS,
  type AccountSection as Section,
} from "@/modules/accounts/types";
import {
  ACCOUNT_SECTIONS as SECTIONS,
  type AccountSection as Section,
} from "@/modules/accounts/types";
import { ConsentToggle } from "./consent-toggle";
import { EspfSync } from "./espf-sync";
import { RecommendationCards } from "./recommendation-cards";

/**
 * Account 360 in the docked drawer (E2-02): header (name, sector, tier, lifecycle, owner) and
 * the Overview tab, and the Contacts (E2-03), Services (E2-04) and Timeline (E2-05) tabs. The selected tab is in the URL
 * (`section`). The other tabs arrive with their tickets (E2-04, E2-05 and on).
 */
export function AccountDrawer({
  open,
  loading,
  overview,
  onClose,
  onRetry,
  section,
  onSectionChange,
  sectionLoading,
  contacts,
  services,
  timeline,
  canEdit,
  consent = null,
  deals = [],
  recommendations = null,
  rulesOn = true,
  canCreateDeal = false,
  canRegenerate = false,
  canContact = false,
  canSyncEspf = false,
  editFields = null,
  owners = [],
  openCases = [],
}: {
  open: boolean;
  /** Another account was picked and is on its way. */
  loading: boolean;
  overview: OverviewState;
  onClose: () => void;
  onRetry: () => void;
  section: Section;
  onSectionChange: (section: Section) => void;
  /** Another tab was picked and its data is on its way. */
  sectionLoading: boolean;
  contacts: ContactsState | null;
  services: ServicesState | null;
  timeline: TimelineState | null;
  canEdit: boolean;
  /** Marketing consent (E8-05), when the user can see the account. */
  consent?: { value: boolean; canEdit: boolean } | null;
  /** The account's open deals with their grade badges (E4-04). */
  deals?: AccountDeal[];
  /** The open account's recommendations (E5-03); null hides the section. */
  recommendations?: RecommendationCard[] | null;
  /** The organisation has recommendation rules switched on (E12-20); false explains an empty list. */
  rulesOn?: boolean;
  canCreateDeal?: boolean;
  canRegenerate?: boolean;
  /** Call and SMS buttons on contacts (E9-06). */
  canContact?: boolean;
  /** The [Sync to eSPF] button (E9-07): managers and admins. */
  canSyncEspf?: boolean;
  /** Starting values for Edit account; null when the user may not edit it. */
  editFields?: AccountEditFields | null;
  /** Who a manager or admin may hand the account to; empty hides the Owner field. */
  owners?: { id: string; name: string }[];
  /** Open support cases by severity, shown above the tabs (E19-05). */
  openCases?: SeverityCount[];
}) {
  const vocabulary = useVocabulary();
  const showRecommendations = useFeature("recommendations");
  const LIFECYCLE_LABEL = useVocabulary().labels.lifecycle;
  const TIER_LABEL = useVocabulary().labels.tier;
  const STAGE_LABEL = stageLabels(useStageConfig());
  const fmt = useFormat();
  const account = overview && overview !== "error" && !loading ? overview : null;
  // Which account the form is open for, so moving to another account closes it.
  const [editing, setEditing] = useState<string | null>(null);

  return (
    <DockedDrawer
      open={open}
      onClose={onClose}
      title={account?.name ?? vocabulary.nouns.account.one}
      subtitle={account ? `${account.sectorName} · ${TIER_LABEL[account.tier]}` : undefined}
      avatar={account && <EntityAvatar name={account.name} />}
      tabs={
        account && (
          <div className="flex flex-col gap-2">
            {openCases.length > 0 && (
              <button
                type="button"
                onClick={() => onSectionChange("cases")}
                data-open-cases
                className="flex flex-wrap items-center gap-1.5 self-start text-left text-xs"
                aria-label={`Open cases: ${openCasesLabel(openCases)}. Show cases`}
              >
                <span className="text-mute font-semibold">Open cases</span>
                {openCases.map((c) => (
                  <Pill
                    key={c.severity}
                    strong={c.severity === "HIGH" || c.severity === "CRITICAL"}
                  >
                    {c.count} {SEVERITY_LABEL[c.severity].toLowerCase()}
                  </Pill>
                ))}
              </button>
            )}
            <div role="tablist" aria-label="Account sections" className="flex flex-wrap gap-1.5">
              {SECTIONS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={section === t.key}
                  onClick={() => onSectionChange(t.key)}
                  className={cn(
                    "h-9 rounded-full px-4 text-sm font-semibold transition-colors",
                    section === t.key ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                  )}
                >
                  {t.key === "contacts"
                    ? account?.kind === "PERSON"
                      ? "Details"
                      : vocabulary.nouns.contact.many
                    : t.label}
                </button>
              ))}
            </div>
          </div>
        )
      }
    >
      {loading ? (
        <GhostRows count={4} />
      ) : overview === "error" ? (
        <ErrorState
          title="This account didn't load"
          text="Something went wrong on our side. Try again in a moment."
          onRetry={onRetry}
        />
      ) : !account ? (
        <EmptyState
          title="Account not available"
          text="It may have been removed, or it belongs to another team."
          actions={null}
        />
      ) : section === "cases" ? (
        <div role="tabpanel" aria-label="Cases">
          <CasesTab key={`cases-${account.id}`} accountId={account.id} />
        </div>
      ) : section === "timeline" ? (
        <div role="tabpanel" aria-label="Timeline">
          <TimelineTab timeline={timeline} loading={sectionLoading} onRetry={onRetry} />
        </div>
      ) : section === "services" ? (
        <div role="tabpanel" aria-label="Services">
          <ServicesTab services={services} loading={sectionLoading} onRetry={onRetry} />
        </div>
      ) : section === "contacts" ? (
        <div role="tabpanel" aria-label={vocabulary.nouns.contact.many}>
          <ContactsTab
            accountId={account.id}
            contacts={contacts ?? []}
            canEdit={canEdit}
            canContact={canContact}
            loading={sectionLoading || contacts === null}
            onRetry={onRetry}
            single={account.kind === "PERSON"}
          />
        </div>
      ) : editing === account.id && editFields?.id === account.id ? (
        <div role="tabpanel" aria-label="Overview">
          <AccountForm
            account={editFields}
            ownerName={account.owner}
            owners={owners}
            onDone={() => setEditing(null)}
          />
        </div>
      ) : (
        <div role="tabpanel" aria-label="Overview" className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Pill strong={account.lifecycle === "AT_RISK"}>
              {LIFECYCLE_LABEL[account.lifecycle]}
            </Pill>
            <span className="text-mute">Owner</span>
            <span className="flex items-center gap-2 font-medium">
              <EntityAvatar name={account.owner} size={24} />
              {account.owner}
            </span>
            {canEdit && editFields?.id === account.id && (
              <span className="ml-auto">
                <AppButton
                  variant="secondary"
                  size="sm"
                  icon={Pencil}
                  onClick={() => setEditing(account.id)}
                >
                  {`Edit ${word(vocabulary, "account", { lower: true })}`}
                </AppButton>
              </span>
            )}
          </div>

          <dl className="grid grid-cols-2 gap-2.5">
            <Stat label={<Term k="arr" />} testId="overview-arr" value={fmt.money(account.arr)} />
            <Stat
              label={
                <>
                  <Term k="openPipeline" /> · {account.openDeals}{" "}
                  {account.openDeals === 1 ? "deal" : "deals"}
                </>
              }
              testId="overview-pipeline"
              value={fmt.money(account.pipeline)}
            />
            <Stat
              label={
                <>
                  <Term k="weighted" /> pipeline
                </>
              }
              testId="overview-weighted"
              value={fmt.money(account.weightedPipeline)}
            />
            <Stat
              label={<Term k="engagement">Engagement score</Term>}
              testId="overview-engagement"
              value={`${account.engagementScore} / 100`}
            />
            <Stat
              label={<Term k="health">Health score</Term>}
              testId="overview-health"
              value={formatHealth(account.healthScore)}
            />
            {account.city && <Stat label="City" value={account.city} />}
          </dl>
          <CustomFieldValues
            entity="ACCOUNT"
            values={account.customFields}
            className="grid grid-cols-2 gap-2.5 text-sm"
          />
          <HandoverPanel key={`handover-${account.id}`} accountId={account.id} />
          <CapturePanel key={`capture-${account.id}`} type="account" id={account.id} />
          <ConversationsPanel key={`conversations-${account.id}`} type="account" id={account.id} />
          <VisitsPanel key={`visits-${account.id}`} type="account" id={account.id} />
          <NextActionCard key={`nba-${account.id}`} type="account" id={account.id} />
          <TasksPanel key={`tasks-${account.id}`} type="account" id={account.id} />
          <LinkedRecordsPanel key={`records-${account.id}`} link="account" id={account.id} />
          <PortalPanel key={`portal-${account.id}`} accountId={account.id} />
          <FilesPanel key={`files-${account.id}`} type="account" id={account.id} />
          {deals.length > 0 && (
            <section aria-labelledby="open-deals-h" className="flex flex-col gap-1.5">
              <h3 id="open-deals-h" className="text-[15px] font-semibold">
                Open deals
              </h3>
              <ul className="flex flex-col gap-1.5">
                {deals.map((d) => (
                  <li key={d.id}>
                    <Link
                      href={`/pipeline?open=${d.id}`}
                      className="bg-soft hover:bg-line flex items-center justify-between gap-3 rounded-2xl px-3.5 py-2.5 transition-colors"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{d.name}</span>
                        <span className="text-mute block text-xs">
                          {STAGE_LABEL[d.stage]} · {fmt.moneyCompact(d.amount)}
                        </span>
                      </span>
                      <GradeBadge grade={d.grade} score={d.score || undefined} />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {/* E20-06: left out while cross-sell recommendations are switched off. */}
          {showRecommendations && recommendations && (
            <RecommendationCards
              accountId={account.id}
              cards={recommendations}
              rulesOn={rulesOn}
              canCreate={canCreateDeal}
              canRegenerate={canRegenerate}
            />
          )}
          {/* Keyed per account so their state resets when another account opens; the prefixes
              keep the two keys distinct, since they are siblings. */}
          {canSyncEspf && <EspfSync key={`espf-${account.id}`} accountId={account.id} />}
          {consent && (
            <ConsentToggle
              key={`consent-${account.id}`}
              accountId={account.id}
              value={consent.value}
              canEdit={consent.canEdit}
            />
          )}
        </div>
      )}
    </DockedDrawer>
  );
}

function Stat({
  label,
  value,
  testId,
}: {
  label: React.ReactNode;
  value: string;
  testId?: string;
}) {
  return (
    <div className="bg-soft rounded-2xl px-3.5 py-3">
      <dt className="text-mute text-xs">{label}</dt>
      <dd data-testid={testId} className="mt-0.5 text-lg font-bold tabular-nums">
        {value}
      </dd>
    </div>
  );
}
