"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronRight, Pencil, Plus } from "lucide-react";

import { useFeature, useVocabulary } from "@/components/industry/industry-provider";
import { CustomFieldValues } from "@/components/customfields/custom-field-values";
import { Term } from "@/components/shared/term";
import { AppButton } from "@/components/shared/app-button";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { EmptyState, ErrorState, GhostRows } from "@/components/shared/page-states";
import { GradeBadge, Pill } from "@/components/shared/pills";
import { CasesTab } from "@/components/cases/cases-tab";
import { FilesPanel } from "@/components/files/files-panel";
import { PortalPanel } from "@/components/portal/portal-panel";
import { LinkedRecordsPanel } from "@/components/recordtypes/linked-records-panel";
import { HandoverPanel } from "@/components/handover/handover-panel";
import { CapturePanel } from "@/components/capture/capture-panel";
import { NextActionCard } from "@/components/nextaction/next-action-card";
import { TasksPanel } from "@/components/tasks/tasks-panel";
import { useFormat } from "@/components/shared/organisation-locale";
import { useStageConfig } from "@/components/pipeline/stage-settings";
import { cn } from "@/lib/utils";
import { formatHealth } from "@/modules/accounts/service";
import {
  ACCOUNT_SECTIONS,
  type AccountEditFields,
  type AccountSection,
} from "@/modules/accounts/types";
import { openCasesLabel } from "@/modules/cases/service";
import { SEVERITY_LABEL, type SeverityCount } from "@/modules/cases/types";
import { word } from "@/modules/industry/service";
import type { AccountDeal, RecommendationCard } from "@/modules/intelligence/types";
import { stageLabels } from "@/modules/pipeline/service";

import type { OverviewState } from "./account-drawer";
import { AccountForm } from "./account-form";
import { ConsentToggle } from "./consent-toggle";
import { ContactsTab, type ContactsState } from "./contacts-tab";
import { EspfSync } from "./espf-sync";
import { LifecycleStatus } from "./lifecycle-status";
import { RecommendationCards } from "./recommendation-cards";
import { ServicesTab, type ServicesState } from "./services-tab";
import { ICON, TimelineTab, type TimelineState } from "./timeline-tab";

/**
 * One account on its own page (P1 design, `/accounts/[id]`): breadcrumb, header with the
 * account's status and main actions, four headline figures, then the tabs. Overview puts the
 * work (next best action, deals, recommendations, recent activity) on the left and who the
 * account is (contacts, services, details, consent) on the right.
 */
export function AccountPage({
  overview,
  section,
  contacts,
  services,
  timeline,
  canEdit,
  consent,
  deals,
  recommendations,
  rulesOn,
  canCreateDeal,
  canRegenerate,
  canContact,
  canSyncEspf,
  editFields,
  owners,
  openCases,
}: {
  overview: OverviewState;
  section: AccountSection;
  contacts: ContactsState | null;
  services: ServicesState | null;
  timeline: TimelineState | null;
  canEdit: boolean;
  consent: { value: boolean; canEdit: boolean } | null;
  deals: AccountDeal[];
  recommendations: RecommendationCard[] | null;
  rulesOn: boolean;
  canCreateDeal: boolean;
  canRegenerate: boolean;
  canContact: boolean;
  canSyncEspf: boolean;
  editFields: AccountEditFields | null;
  owners: { id: string; name: string }[];
  openCases: SeverityCount[];
}) {
  const vocabulary = useVocabulary();
  const showRecommendations = useFeature("recommendations");
  const { tier: TIER_LABEL, lifecycle: LIFECYCLE_LABEL } = vocabulary.labels;
  const fmt = useFormat();
  const router = useRouter();
  const pathname = usePathname();
  const [editing, setEditing] = useState(false);
  const [tab, setTab] = useState(section);
  const [tabPending, startTab] = useTransition();
  if (tab !== section && !tabPending) setTab(section);

  const accountsWord = word(vocabulary, "account", { plural: true });
  const back = (
    <nav aria-label="Breadcrumb" className="text-mute flex items-center gap-1.5 text-[13px]">
      <Link href="/accounts" className="text-ink underline underline-offset-4">
        {accountsWord}
      </Link>
      {overview && overview !== "error" && (
        <>
          <ChevronRight aria-hidden className="size-3.5" />
          <span className="truncate">{overview.name}</span>
        </>
      )}
    </nav>
  );

  if (overview === "error") {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <ErrorState
            title="This account didn't load"
            text="Something went wrong on our side. Try again in a moment."
            onRetry={() => router.refresh()}
          />
        </section>
      </div>
    );
  }
  if (!overview) {
    return (
      <div className="flex flex-col gap-4">
        {back}
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <EmptyState
            title="Account not available"
            text="It may have been removed, or it belongs to another team."
            actions={
              <Link
                href="/accounts"
                className="bg-ink text-shell inline-flex h-11 items-center rounded-full px-5 text-sm font-semibold"
              >
                {`Back to ${accountsWord.toLowerCase()}`}
              </Link>
            }
          />
        </section>
      </div>
    );
  }

  const account = overview;
  function changeTab(next: AccountSection) {
    setTab(next);
    setEditing(false);
    startTab(() =>
      router.replace(next === "overview" ? pathname : `${pathname}?section=${next}`, {
        scroll: false,
      }),
    );
  }

  return (
    <div className="flex flex-col gap-[22px]">
      {back}

      <header className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-4">
          <EntityAvatar name={account.name} size={64} className="bg-card" />
          <div className="min-w-0">
            <h1 className="truncate text-[26px] leading-tight font-bold tracking-tight">
              {account.name}
            </h1>
            <p className="text-mute mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
              <LifecycleStatus
                lifecycle={account.lifecycle}
                label={LIFECYCLE_LABEL[account.lifecycle]}
              />
              <span aria-hidden>·</span>
              <span>{account.sectorName}</span>
              <span aria-hidden>·</span>
              <span>{TIER_LABEL[account.tier]}</span>
              {account.city && (
                <>
                  <span aria-hidden>·</span>
                  <span>{account.city}</span>
                </>
              )}
              <span aria-hidden>·</span>
              <span className="text-ink inline-flex items-center gap-1.5">
                <EntityAvatar name={account.owner} size={22} />
                <span className="sr-only">Owner </span>
                {account.owner}
              </span>
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEdit && editFields && (
            <AppButton
              variant="secondary"
              icon={Pencil}
              onClick={() => {
                setEditing(true);
                if (tab !== "overview") changeTab("overview");
              }}
            >
              Edit
            </AppButton>
          )}
          {canCreateDeal && (
            <Link
              href={`/pipeline?open=new&account=${account.id}`}
              className="bg-signal text-signal-fg inline-flex h-11 items-center gap-2 rounded-full pr-5 pl-1.5 text-sm font-semibold transition-opacity hover:opacity-90"
            >
              <span className="bg-ink text-signal grid size-[34px] place-items-center rounded-full">
                <Plus aria-hidden className="size-4" />
              </span>
              New deal
            </Link>
          )}
        </div>
      </header>

      <dl className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        <Figure label={<Term k="arr" />} value={fmt.money(account.arr)} testId="overview-arr" />
        <Figure
          label={<Term k="openPipeline" />}
          value={fmt.money(account.pipeline)}
          note={`${account.openDeals} ${account.openDeals === 1 ? "deal" : "deals"} · ${fmt.moneyCompact(account.weightedPipeline)} weighted`}
          testId="overview-pipeline"
        />
        <Figure
          label={<Term k="engagement">Engagement score</Term>}
          value={`${account.engagementScore} / 100`}
          testId="overview-engagement"
        />
        <Figure
          label={<Term k="health">Health score</Term>}
          value={formatHealth(account.healthScore)}
          note={openCases.length ? openCasesLabel(openCases) : "No open cases"}
          testId="overview-health"
        />
      </dl>

      <div className="flex flex-col gap-2">
        {openCases.length > 0 && (
          <button
            type="button"
            onClick={() => changeTab("cases")}
            className="flex flex-wrap items-center gap-1.5 self-start text-left text-xs"
            aria-label={`Open cases: ${openCasesLabel(openCases)}. Show cases`}
          >
            <span className="text-mute font-semibold">Open cases</span>
            {openCases.map((c) => (
              <Pill key={c.severity} strong={c.severity === "HIGH" || c.severity === "CRITICAL"}>
                {c.count} {SEVERITY_LABEL[c.severity].toLowerCase()}
              </Pill>
            ))}
          </button>
        )}
        <div role="tablist" aria-label="Account sections" className="flex flex-wrap gap-1.5">
          {ACCOUNT_SECTIONS.map((t) => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => changeTab(t.key)}
              className={cn(
                "h-9 rounded-full px-4 text-sm font-semibold transition-colors",
                tab === t.key ? "bg-ink text-shell" : "bg-card hover:bg-line",
              )}
            >
              {t.key === "contacts"
                ? account.kind === "PERSON"
                  ? "Details"
                  : vocabulary.nouns.contact.many
                : t.label}
            </button>
          ))}
        </div>
      </div>

      {tabPending ? (
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <GhostRows count={4} />
        </section>
      ) : tab !== "overview" ? (
        <section role="tabpanel" className="bg-card rounded-card p-4 md:p-[26px]">
          {tab === "cases" ? (
            <CasesTab key={`cases-${account.id}`} accountId={account.id} />
          ) : tab === "timeline" ? (
            <TimelineTab timeline={timeline} loading={false} onRetry={() => router.refresh()} />
          ) : tab === "services" ? (
            <ServicesTab services={services} loading={false} onRetry={() => router.refresh()} />
          ) : (
            <ContactsTab
              accountId={account.id}
              contacts={contacts === "error" ? "error" : (contacts ?? [])}
              canEdit={canEdit}
              canContact={canContact}
              loading={contacts === null}
              onRetry={() => router.refresh()}
              single={account.kind === "PERSON"}
            />
          )}
        </section>
      ) : editing && editFields ? (
        <section role="tabpanel" aria-label="Edit" className="bg-card rounded-card p-4 md:p-[26px]">
          <AccountForm
            account={editFields}
            ownerName={account.owner}
            owners={owners}
            onDone={() => setEditing(false)}
          />
        </section>
      ) : (
        <div
          role="tabpanel"
          aria-label="Overview"
          className="grid items-start gap-[22px] lg:grid-cols-[minmax(0,1fr)_340px]"
        >
          <div className="flex min-w-0 flex-col gap-[22px]">
            <Panel>
              <div className="flex flex-col gap-4">
                <NextActionCard key={`nba-${account.id}`} type="account" id={account.id} />
                <CapturePanel key={`capture-${account.id}`} type="account" id={account.id} />
                <HandoverPanel key={`handover-${account.id}`} accountId={account.id} />
                <TasksPanel key={`tasks-${account.id}`} type="account" id={account.id} />
              </div>
            </Panel>
            <OpenDeals deals={deals} accountId={account.id} canCreate={canCreateDeal} />
            {showRecommendations && recommendations && (
              <Panel>
                <RecommendationCards
                  accountId={account.id}
                  cards={recommendations}
                  rulesOn={rulesOn}
                  canCreate={canCreateDeal}
                  canRegenerate={canRegenerate}
                />
              </Panel>
            )}
            <RecentActivity timeline={timeline} onAll={() => changeTab("timeline")} />
            <Panel>
              <div className="flex flex-col gap-4">
                <LinkedRecordsPanel key={`records-${account.id}`} link="account" id={account.id} />
                <PortalPanel key={`portal-${account.id}`} accountId={account.id} />
                <FilesPanel key={`files-${account.id}`} type="account" id={account.id} />
              </div>
            </Panel>
          </div>

          <div className="flex min-w-0 flex-col gap-[22px]">
            <ContactsSummary
              contacts={contacts}
              title={vocabulary.nouns.contact.many}
              onAll={() => changeTab("contacts")}
            />
            <ServicesSummary services={services} onAll={() => changeTab("services")} />
            <Panel title="Details">
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-sm">
                <dt className="text-mute">{word(vocabulary, "sector")}</dt>
                <dd className="text-right font-medium">{account.sectorName}</dd>
                <dt className="text-mute">Tier</dt>
                <dd className="text-right font-medium">{TIER_LABEL[account.tier]}</dd>
                {account.city && (
                  <>
                    <dt className="text-mute">City</dt>
                    <dd className="text-right font-medium">{account.city}</dd>
                  </>
                )}
                {editFields?.website && (
                  <>
                    <dt className="text-mute">Website</dt>
                    <dd className="truncate text-right font-medium">{editFields.website}</dd>
                  </>
                )}
                {editFields?.employees != null && (
                  <>
                    <dt className="text-mute">Employees</dt>
                    <dd className="text-right font-medium tabular-nums">
                      {editFields.employees.toLocaleString("en")}
                    </dd>
                  </>
                )}
                {editFields?.sites != null && (
                  <>
                    <dt className="text-mute">Sites</dt>
                    <dd className="text-right font-medium tabular-nums">{editFields.sites}</dd>
                  </>
                )}
              </dl>
              <CustomFieldValues
                entity="ACCOUNT"
                values={account.customFields}
                className="mt-3 grid grid-cols-2 gap-2.5 text-sm"
              />
              {consent && (
                <div className="border-line mt-4 border-t pt-4">
                  <ConsentToggle
                    key={`consent-${account.id}`}
                    accountId={account.id}
                    value={consent.value}
                    canEdit={consent.canEdit}
                  />
                </div>
              )}
              {canSyncEspf && (
                <div className="border-line mt-4 border-t pt-4">
                  <EspfSync key={`espf-${account.id}`} accountId={account.id} />
                </div>
              )}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

function Panel({
  title,
  action,
  children,
}: {
  title?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-card rounded-card p-4 md:p-[22px]">
      {title && (
        <div className="mb-3.5 flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

function SmallButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="bg-soft hover:bg-line h-[34px] rounded-full px-3.5 text-[13px] font-semibold transition-colors"
    >
      {children}
    </button>
  );
}

function Figure({
  label,
  value,
  note,
  testId,
}: {
  label: React.ReactNode;
  value: string;
  note?: string;
  testId?: string;
}) {
  return (
    <div className="bg-card rounded-[20px] px-[18px] py-4">
      <dt className="text-mute text-[12.5px]">{label}</dt>
      <dd data-testid={testId} className="mt-1 text-[22px] font-bold tabular-nums">
        {value}
      </dd>
      {note && <dd className="text-mute text-[12.5px]">{note}</dd>}
    </div>
  );
}

function OpenDeals({
  deals,
  accountId,
  canCreate,
}: {
  deals: AccountDeal[];
  accountId: string;
  canCreate: boolean;
}) {
  const fmt = useFormat();
  const STAGE_LABEL = stageLabels(useStageConfig());
  return (
    <Panel
      title="Open deals"
      action={
        deals.length > 0 ? (
          <Link
            href="/pipeline"
            className="bg-soft hover:bg-line inline-flex h-[34px] items-center rounded-full px-3.5 text-[13px] font-semibold transition-colors"
          >
            View in pipeline
          </Link>
        ) : null
      }
    >
      {deals.length === 0 ? (
        <p className="text-mute text-sm">
          No open deals.{" "}
          {canCreate && (
            <Link
              href={`/pipeline?open=new&account=${accountId}`}
              className="text-ink font-semibold underline underline-offset-4"
            >
              Start one
            </Link>
          )}
        </p>
      ) : (
        <ul className="flex flex-col">
          {deals.map((d) => (
            <li key={d.id} className="border-line not-last:border-b">
              <Link
                href={`/pipeline?open=${d.id}`}
                className="hover:bg-main -mx-2 flex items-center gap-3 px-2 py-3 transition-colors"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{d.name}</span>
                  <span className="text-mute block text-xs">{STAGE_LABEL[d.stage]}</span>
                </span>
                <GradeBadge grade={d.grade} score={d.score || undefined} />
                <b className="w-20 text-right text-sm tabular-nums">{fmt.moneyCompact(d.amount)}</b>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function RecentActivity({ timeline, onAll }: { timeline: TimelineState | null; onAll: () => void }) {
  const fmt = useFormat();
  const EVENT_TYPE_LABEL = useVocabulary().labels.engagementType;
  return (
    <Panel title="Recent activity" action={<SmallButton onClick={onAll}>Full timeline</SmallButton>}>
      {timeline === "error" ? (
        <p className="text-mute text-sm">Activity didn&apos;t load. Open the timeline to retry.</p>
      ) : !timeline || timeline.events.length === 0 ? (
        <p className="text-mute text-sm">Nothing logged yet.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {timeline.events.map((e) => {
            const Icon = ICON[e.type];
            return (
              <li key={e.id} className="grid grid-cols-[34px_1fr_auto] items-center gap-3 py-1.5">
                <span className="bg-soft grid size-[34px] place-items-center rounded-full">
                  <Icon aria-hidden className="size-4" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold">{e.title}</span>
                  <span className="text-mute block truncate text-xs">
                    {[EVENT_TYPE_LABEL[e.type], e.contact, e.createdBy && `by ${e.createdBy}`]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span className="text-mute text-xs whitespace-nowrap">{fmt.date(e.occurredAt)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function ContactsSummary({
  contacts,
  title,
  onAll,
}: {
  contacts: ContactsState | null;
  title: string;
  onAll: () => void;
}) {
  const list = contacts && contacts !== "error" ? contacts : [];
  const top = [...list].sort((a, b) => b.influence - a.influence).slice(0, 4);
  return (
    <Panel title={title} action={<SmallButton onClick={onAll}>{list.length ? "All" : "Add"}</SmallButton>}>
      {contacts === "error" ? (
        <p className="text-mute text-sm">Contacts didn&apos;t load.</p>
      ) : top.length === 0 ? (
        <p className="text-mute text-sm">No contacts yet.</p>
      ) : (
        <ul className="flex flex-col gap-1">
          {top.map((c) => {
            const name = `${c.firstName} ${c.lastName}`.trim();
            return (
              <li key={c.id} className="flex items-center gap-3 py-1.5">
                <EntityAvatar name={name} size={36} />
                <span className="min-w-0">
                  <b className="block truncate text-sm font-semibold">{name}</b>
                  <span className="text-mute block truncate text-xs">
                    {[c.title, c.email].filter(Boolean).join(" · ") || "No title"}
                  </span>
                </span>
              </li>
            );
          })}
          {list.length > top.length && (
            <li className="text-mute pt-1 text-xs">{`and ${list.length - top.length} more`}</li>
          )}
        </ul>
      )}
    </Panel>
  );
}

function ServicesSummary({
  services,
  onAll,
}: {
  services: ServicesState | null;
  onAll: () => void;
}) {
  const fmt = useFormat();
  const active = services && services !== "error" ? services.active : [];
  return (
    <Panel title="Active services" action={<SmallButton onClick={onAll}>All</SmallButton>}>
      {services === "error" ? (
        <p className="text-mute text-sm">Services didn&apos;t load.</p>
      ) : active.length === 0 ? (
        <p className="text-mute text-sm">No active services.</p>
      ) : (
        <ul className="flex flex-col">
          {active.map((s) => (
            <li
              key={s.id}
              className="border-line flex justify-between gap-3 py-2 text-sm not-last:border-b"
            >
              <span className="truncate">{s.name}</span>
              <b className="tabular-nums">{fmt.money(s.annualValue)}</b>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
