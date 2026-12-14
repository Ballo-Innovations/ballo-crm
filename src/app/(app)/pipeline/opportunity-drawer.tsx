"use client";

import { useFeature, useVocabulary } from "@/components/industry/industry-provider";
import { useStageConfig } from "@/components/pipeline/stage-settings";
import {
  isOpenStage,
  isScored,
  lastOpenStage,
  openStages,
  stageLabels,
} from "@/modules/pipeline/service";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ClipboardPaste, FileSignature, Plus, Sparkles, Trophy, XCircle } from "lucide-react";

import { BrutusAsksMissing, DealSentence } from "@/components/assist/deal-views";
import { FORM_VIEW, InputViews, PasteView, useAssistFill } from "@/components/assist/input-views";
import Link from "next/link";

import { CommitteeEditor } from "@/components/abm/committee-map";
import { DealCommsPanel } from "@/components/campaigns/deal-comms";
import {
  FilledNote,
  FormChecks,
  SuggestionChip,
  Suggestions,
  readFields,
  setFieldValue,
  useFill,
} from "@/components/assist/form-assist";
import { notify } from "@/components/feedback/notify";
import { CustomFieldInputs } from "@/components/customfields/custom-field-inputs";
import { CustomFieldValues } from "@/components/customfields/custom-field-values";
import { DrawerActions } from "@/components/shared/docked-drawer";
import { AppButton } from "@/components/shared/app-button";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { GradeBadge, Pill } from "@/components/shared/pills";
import { CompetitorsPanel } from "@/components/competitors/deal-competitors";
import { MaterialsPanel } from "@/components/materials/deal-materials";
import { DiscoveryPanel, ObjectionsPanel } from "@/components/playbook/deal-playbook";
import { QuotesPanel } from "@/components/quotes/quotes-panel";
import { FilesPanel } from "@/components/files/files-panel";
import { LinkedRecordsPanel } from "@/components/recordtypes/linked-records-panel";
import { CapturePanel } from "@/components/capture/capture-panel";
import { ConversationsPanel } from "@/components/conversations/conversations-panel";
import { RiskFlagsPanel } from "@/components/dealrisk/risk-flags-panel";
import { NextActionCard } from "@/components/nextaction/next-action-card";
import { TasksPanel } from "@/components/tasks/tasks-panel";
import { useFormat } from "@/components/shared/organisation-locale";
import type { Formatter } from "@/lib/format";
import { cn } from "@/lib/utils";
import { dealHintsAction } from "@/modules/assist/actions";
import { dealChecks } from "@/modules/assist/service";
import { DEAL_FIELDS, type DealFields, type DealHints } from "@/modules/assist/types";
import { groupTimeline } from "@/modules/accounts/service";
import {
  createOpportunityAction,
  logActivityAction,
  updateOpportunityAction,
} from "@/modules/pipeline/actions";
import type { CommitteeView } from "@/modules/abm/types";
import type { ActionTarget, OpportunityPrefill, ScoreView } from "@/modules/intelligence/types";
import { closeDateLabel, missingCommitteeRoles } from "@/modules/pipeline/service";
import {
  ACTIVITY_TYPES,
  LOST_STAGE,
  type StageKey,
  WON_STAGE,
  type OpportunityDetail,
} from "@/modules/pipeline/types";

import { ScorePanel } from "./score-panel";

const FIX_TOAST = "deal-form-errors";

/** The opportunity drawer's body (E1-05): summary and actions, committee, activity; or the form. */
export function OpportunityDrawerBody({
  openId,
  deal,
  preset,
  accounts,
  owners = [],
  canCreate,
  canEdit,
  canContract = false,
  committee = null,
  score = null,
  initialTab = "overview",
  prefill = null,
  fill = null,
  onMove,
  onCloseDeal,
  onSaved,
  onCancel,
  onRetry,
}: {
  openId: string;
  deal: OpportunityDetail | "error" | null;
  preset: StageKey;
  accounts: { id: string; name: string }[];
  /** Managers and admins may change the owner (empty for reps, who keep their deals). */
  owners?: { id: string; name: string }[];
  canCreate: boolean;
  canEdit: boolean;
  /** Legal, managers and admins may turn a won deal into a contract (E7-07). */
  canContract?: boolean;
  /** The buying committee map and editor (E3-02); without it the drawer lists the committee. */
  committee?: CommitteeView | null;
  /** The score explanation for the Score tab (E4-03). */
  score?: ScoreView | null;
  /** The tab the URL asked for (`?tab=score`). */
  initialTab?: DealTab;
  /** A new deal opened from a recommendation starts with these (E5-03). */
  prefill?: OpportunityPrefill | null;
  /** A new deal opened from Brutus's confirm card starts with these (E5-13). */
  fill?: Record<string, string> | null;
  onMove: (stage: StageKey) => void;
  onCloseDeal: (stage: StageKey) => void;
  onSaved: (id: string) => void;
  onCancel: () => void;
  onRetry: () => void;
}) {
  const [editing, setEditing] = useState(false);

  if (openId === "new") {
    return canCreate ? (
      <DealForm
        deal={null}
        prefill={prefill}
        fill={fill}
        preset={preset}
        accounts={accounts}
        onSaved={onSaved}
        onCancel={onCancel}
      />
    ) : (
      <EmptyState
        title="Read only"
        text="Your role can view deals but not add them."
        actions={null}
      />
    );
  }
  if (deal === "error") {
    return (
      <ErrorState title="This deal didn't load" text="Try again in a moment." onRetry={onRetry} />
    );
  }
  if (!deal) {
    return (
      <EmptyState
        title="Deal not available"
        text="It may have been removed, or it belongs to another team."
        actions={null}
      />
    );
  }
  if (editing) {
    return (
      <DealForm
        key={deal.id}
        deal={deal}
        preset={preset}
        accounts={accounts}
        owners={owners}
        onSaved={() => setEditing(false)}
        onCancel={() => setEditing(false)}
      />
    );
  }
  return (
    <DealSummary
      deal={deal}
      committee={committee?.opportunityId === deal.id ? committee : null}
      score={score}
      initialTab={initialTab}
      canEdit={canEdit}
      canContract={canContract}
      onEdit={() => setEditing(true)}
      onMove={onMove}
      onCloseDeal={onCloseDeal}
    />
  );
}

export const DEAL_TABS = [
  { key: "overview", label: "Overview" },
  { key: "score", label: "Score" },
] as const;
export type DealTab = (typeof DEAL_TABS)[number]["key"];

/** Keeps `?tab=` in step with the drawer's tab without asking the server for the page again. */
function writeTabToUrl(tab: DealTab) {
  const url = new URL(window.location.href);
  if (tab === "overview") url.searchParams.delete("tab");
  else url.searchParams.set("tab", tab);
  window.history.replaceState(null, "", url);
}

function DealSummary({
  deal,
  committee,
  score,
  initialTab,
  canEdit,
  canContract,
  onEdit,
  onMove,
  onCloseDeal,
}: {
  deal: OpportunityDetail;
  committee: CommitteeView | null;
  score: ScoreView | null;
  initialTab: DealTab;
  canEdit: boolean;
  canContract: boolean;
  onEdit: () => void;
  onMove: (stage: StageKey) => void;
  onCloseDeal: (stage: StageKey) => void;
}) {
  const showCommittee = useFeature("buyingCommittee");
  const EVENT_TYPE_LABEL = useVocabulary().labels.engagementType;
  const COMMITTEE_ROLE_LABEL = useVocabulary().labels.committeeRole;
  const stageConfig = useStageConfig();
  const STAGE_LABEL = stageLabels(stageConfig);
  const fmt = useFormat();
  const [logging, setLogging] = useState(false);
  const [tab, setTab] = useState<DealTab>(initialTab);
  /** The section a next best action sent the rep to; scrolled into view once it is on screen. */
  const [goTo, setGoTo] = useState<"committee-h" | "activity-h" | null>(null);
  const tabRefs = useRef<Partial<Record<DealTab, HTMLButtonElement | null>>>({});

  function pickTab(next: DealTab, focus = false) {
    setTab(next);
    writeTabToUrl(next);
    if (focus) tabRefs.current[next]?.focus();
  }

  useEffect(() => {
    if (tab !== "overview" || !goTo) return;
    document.getElementById(goTo)?.scrollIntoView({ block: "start", behavior: "smooth" });
    setGoTo(null);
  }, [tab, goTo]);

  /** A next best action opens the form that does it (design system, "Score explanation"). */
  function act(target: ActionTarget) {
    if (target === "edit") return onEdit();
    if (target === "committee" || target === "activity") {
      if (target === "activity") setLogging(true);
      setGoTo(target === "committee" ? "committee-h" : "activity-h");
      pickTab("overview");
    }
  }
  const actionHref: Partial<Record<ActionTarget, string>> = {
    engagement: "/engagement",
    account: `/accounts?open=${deal.account.id}`,
  };

  const open = isOpenStage(deal.stage);
  const stageChoices = openStages(stageConfig);
  // Up to four stages fit one row of the switch; more wrap into rows of four.
  const stageCols = Math.min(stageChoices.length, 4);
  const missing = missingCommitteeRoles(deal.committee);
  const facts: [string, React.ReactNode][] = [
    ["Weighted", fmt.valueCompact(deal.weightedValue)],
    [
      "Expected close",
      `${fmt.day(deal.closeDate, { year: true })} · ${open ? closeDateLabel(deal.closeDate, new Date(), fmt.timeZone) : STAGE_LABEL[deal.stage]}`,
    ],
    ["Owner", deal.owner],
    [
      "Products",
      deal.productCodes.length ? (
        // E15-02: each product opens its sheet.
        <span className="flex flex-wrap gap-x-2">
          {deal.productCodes.map((code) => (
            <Link
              key={code}
              href={`/products?open=${encodeURIComponent(code)}`}
              className="underline underline-offset-2"
            >
              {code}
            </Link>
          ))}
        </span>
      ) : null,
    ],
    ["Budget", deal.budgetConfirmed ? "Confirmed" : "Not confirmed"],
    ["Lost because", deal.lostReason],
    ["Last activity", fmt.relative(deal.lastActivityAt)],
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-end justify-between gap-3">
        <div>
          <p className="text-mute text-xs">Annual value</p>
          <p
            data-testid="deal-amount"
            className="text-[26px] font-bold tracking-tight tabular-nums"
          >
            {fmt.value(deal.amount)}
          </p>
        </div>
        {isScored(deal.score) ? (
          <GradeBadge grade={deal.grade} score={deal.score} />
        ) : (
          <Pill>Not scored yet</Pill>
        )}
      </div>

      <div role="tablist" aria-label="Deal sections" className="flex gap-1.5">
        {DEAL_TABS.map((t, i) => (
          <button
            key={t.key}
            ref={(el) => {
              tabRefs.current[t.key] = el;
            }}
            type="button"
            role="tab"
            id={`deal-tab-${t.key}`}
            aria-selected={tab === t.key}
            aria-controls={`deal-panel-${t.key}`}
            tabIndex={tab === t.key ? 0 : -1}
            onClick={() => pickTab(t.key)}
            onKeyDown={(e) => {
              const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              const to =
                e.key === "Home"
                  ? DEAL_TABS[0]
                  : e.key === "End"
                    ? DEAL_TABS.at(-1)
                    : step
                      ? DEAL_TABS[(i + step + DEAL_TABS.length) % DEAL_TABS.length]
                      : null;
              if (!to) return;
              e.preventDefault();
              pickTab(to.key, true);
            }}
            className={cn(
              "h-9 rounded-full px-4 text-sm font-semibold transition-colors",
              tab === t.key ? "bg-ink text-shell" : "bg-soft hover:bg-line",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "score" ? (
        <div role="tabpanel" id="deal-panel-score" aria-labelledby="deal-tab-score">
          <ScorePanel score={score} onAction={canEdit ? act : null} actionHref={actionHref} />
        </div>
      ) : (
        <OverviewPanel>
          {open ? (
            <div
              role="radiogroup"
              aria-label="Stage"
              className={cn(
                "bg-soft grid gap-1 p-1",
                stageChoices.length > 4 ? "rounded-[22px]" : "rounded-full",
              )}
              style={{ gridTemplateColumns: `repeat(${stageCols}, minmax(0, 1fr))` }}
            >
              {stageChoices.map(({ stage: s, name }) => (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={deal.stage === s}
                  disabled={!canEdit}
                  onClick={() => deal.stage !== s && onMove(s)}
                  className={cn(
                    "truncate rounded-full px-1 py-2 text-xs font-semibold transition-colors disabled:cursor-default",
                    deal.stage === s ? "bg-ink text-shell" : "text-mute hover:text-ink",
                  )}
                  title={name}
                >
                  {name}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2">
              <Pill strong>{STAGE_LABEL[deal.stage]}</Pill>
              {canEdit && (
                <AppButton
                  variant="secondary"
                  onClick={() => onMove(lastOpenStage(stageConfig).stage)}
                >
                  Reopen
                </AppButton>
              )}
            </div>
          )}

          {canContract && deal.stage === WON_STAGE && (
            <Link
              href={`/contracts?open=new&account=${deal.account.id}&opportunity=${deal.id}`}
              onClick={(e) => e.stopPropagation()}
              className="bg-signal text-signal-fg inline-flex h-11 items-center justify-center gap-2 self-start rounded-full px-5 text-sm font-semibold hover:opacity-90"
            >
              <FileSignature className="size-4" aria-hidden />
              Generate contract
            </Link>
          )}

          {canEdit && (
            <div className="flex flex-wrap gap-2">
              <AppButton variant="secondary" size="sm" onClick={onEdit}>
                Edit deal
              </AppButton>
              {open && (
                <>
                  <AppButton
                    variant="secondary"
                    size="sm"
                    icon={Trophy}
                    onClick={() => onCloseDeal(WON_STAGE)}
                  >
                    Mark as won
                  </AppButton>
                  <AppButton
                    variant="destructive"
                    size="sm"
                    icon={XCircle}
                    onClick={() => onCloseDeal(LOST_STAGE)}
                  >
                    Mark as lost
                  </AppButton>
                </>
              )}
            </div>
          )}

          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            {facts
              .filter(([, v]) => v)
              .map(([k, v]) => (
                <div
                  key={k}
                  className={cn(k === "Expected close" || k === "Lost because" ? "col-span-2" : "")}
                >
                  <dt className="text-mute text-xs">{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            <CustomFieldValues entity="OPPORTUNITY" values={deal.customFields} bare />
          </dl>

          <CapturePanel key={`capture-${deal.id}`} type="opportunity" id={deal.id} />
          <ConversationsPanel key={`conversations-${deal.id}`} type="opportunity" id={deal.id} />
          <RiskFlagsPanel key={`risk-${deal.id}`} opportunityId={deal.id} />

          <NextActionCard key={`nba-${deal.id}`} type="opportunity" id={deal.id} />

          <TasksPanel key={`tasks-${deal.id}`} type="opportunity" id={deal.id} />

          <LinkedRecordsPanel key={`records-${deal.id}`} link="deal" id={deal.id} />

          <FilesPanel key={`files-${deal.id}`} type="opportunity" id={deal.id} />

          <MaterialsPanel
            key={`materials-${deal.id}-${deal.productCodes.join(",")}`}
            dealId={deal.id}
          />

          <QuotesPanel key={`quotes-${deal.id}`} dealId={deal.id} />

          <CompetitorsPanel key={`competitors-${deal.id}`} dealId={deal.id} />

          <DiscoveryPanel
            key={`discovery-${deal.id}-${deal.stage}-${deal.productCodes.join(",")}`}
            dealId={deal.id}
          />

          <ObjectionsPanel
            key={`objections-${deal.id}-${deal.productCodes.join(",")}`}
            dealId={deal.id}
          />

          {/* E20-06: hidden while the organisation has the buying committee switched off. */}
          {showCommittee && (
            <section aria-labelledby="committee-h" className="flex flex-col gap-2">
              <h3 id="committee-h" className="scroll-mt-4 text-[15px] font-semibold">
                Buying committee
              </h3>
              {committee ? (
                <CommitteeEditor committee={committee} />
              ) : deal.committee.length ? (
                <ul className="flex flex-col gap-1">
                  {deal.committee.map((m) => (
                    <li
                      key={m.id}
                      className="bg-soft flex items-center justify-between gap-2 rounded-2xl px-3 py-2"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium">{m.name}</span>
                        {m.title && (
                          <span className="text-mute block truncate text-xs">{m.title}</span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-1.5">
                        <Pill>{COMMITTEE_ROLE_LABEL[m.role]}</Pill>
                        {m.engaged && <Pill strong>Engaged</Pill>}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-mute text-sm">No one on the buying committee yet.</p>
              )}
              {!committee && missing.length > 0 && (
                <p className="text-mute text-xs">
                  Missing: {missing.map((r) => COMMITTEE_ROLE_LABEL[r]).join(", ")}
                </p>
              )}
            </section>
          )}

          <DealCommsPanel key={`comms-${deal.id}`} dealId={deal.id} />

          <section aria-labelledby="activity-h" className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <h3 id="activity-h" className="scroll-mt-4 text-[15px] font-semibold">
                Activity
              </h3>
              {canEdit && !logging && (
                <AppButton variant="tertiary" size="sm" onClick={() => setLogging(true)}>
                  Log activity
                </AppButton>
              )}
            </div>
            {logging && (
              <ActivityForm
                dealId={deal.id}
                contacts={deal.contacts}
                onDone={() => setLogging(false)}
              />
            )}
            {deal.events.length ? (
              groupTimeline(deal.events, new Date(), fmt.timeZone).map((g) => (
                <div key={g.label} className="flex flex-col gap-1">
                  <h4 className="text-mute text-xs font-semibold">{g.label}</h4>
                  <ul className="flex flex-col gap-1">
                    {g.items.map((e) => (
                      <li key={e.id} className="flex items-start justify-between gap-3 py-1">
                        <span className="min-w-0">
                          <span className="block text-sm font-medium">{e.title}</span>
                          <span className="text-mute block text-xs">
                            {[
                              EVENT_TYPE_LABEL[e.type],
                              e.contact,
                              e.createdBy && `by ${e.createdBy}`,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </span>
                        <span className="text-mute shrink-0 text-xs">
                          {fmt.relative(e.occurredAt)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            ) : (
              <p className="text-mute text-sm">No activity on this deal yet.</p>
            )}
          </section>
        </OverviewPanel>
      )}
    </div>
  );
}

function OverviewPanel({ children }: { children: React.ReactNode }) {
  return (
    <div
      role="tabpanel"
      id="deal-panel-overview"
      aria-labelledby="deal-tab-overview"
      className="flex flex-col gap-6"
    >
      {children}
    </div>
  );
}

/** Whole units with thousands separators, for suggestion text. */
const kw = (k: number) => k.toLocaleString("en-US", { maximumFractionDigits: 0 });

/** Stored minor units as the amount a person types, in the organisation's currency: "250,000.5". */
const amountText = (fmt: Formatter, minor: number) =>
  fmt.valueMajor(minor).toLocaleString("en-US", { maximumFractionDigits: 3 });

const DEAL_LABELS: Record<string, string> = {
  accountId: "Account",
  name: "Deal name",
  amount: "Annual value",
  closeDate: "Expected close",
  productCodes: "Products",
};

function DealForm({
  deal,
  prefill = null,
  fill = null,
  preset,
  accounts,
  owners = [],
  onSaved,
  onCancel,
}: {
  deal: OpportunityDetail | null;
  prefill?: OpportunityPrefill | null;
  fill?: Record<string, string> | null;
  preset: StageKey;
  accounts: { id: string; name: string }[];
  owners?: { id: string; name: string }[];
  onSaved: (id: string) => void;
  onCancel: () => void;
}) {
  const router = useRouter();
  const STAGE_LABEL = stageLabels(useStageConfig());
  const fmt = useFormat();
  /** E21-02: no currency sign before a count. */
  const cur = fmt.counts ? "" : fmt.symbol;
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSaving] = useTransition();
  // Smart forms (E5-10 to E5-14), for a new deal only.
  const assist = !deal;
  const filler = useFill(form, DEAL_FIELDS);
  const [fields, setFields] = useState<DealFields>({});
  const [hints, setHints] = useState<DealHints | null>(null);
  const [closeHelp, setCloseHelp] = useState<string | undefined>(undefined);
  const accountId = fields.accountId ?? "";
  const [view, setView] = useState<string>(assist ? "sentence" : FORM_VIEW);
  const paste = useAssistFill("deal", (values, source) => {
    filler.apply(values, source);
    track();
    setView(FORM_VIEW);
  });

  // Brutus's proposal opened here: fill the form once it is on screen.
  useEffect(() => {
    if (!assist) return;
    if (fill && Object.keys(fill).length) filler.apply(fill, "proposal");
    setFields(readFields(form.current, DEAL_FIELDS));
    // Once, on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Defaults and suggestions follow the account.
  useEffect(() => {
    if (!assist) return;
    let live = true;
    dealHintsAction(accountId || null).then((res) => {
      if (!live || !res.ok) return;
      setHints(res.data);
      const close = form.current?.elements.namedItem("closeDate");
      if (close instanceof HTMLInputElement && !close.value) {
        setFieldValue(close, res.data.closeDate);
        setCloseHelp(res.data.closeDateReason);
      }
    });
    return () => {
      live = false;
    };
  }, [assist, accountId]);

  function track() {
    if (assist) setFields(readFields(form.current, DEAL_FIELDS));
  }

  function setField(name: string, value: string) {
    const el = form.current?.elements.namedItem(name);
    if (el instanceof HTMLInputElement) setFieldValue(el, value);
  }

  const checks = assist ? dealChecks(fields, hints, new Date()) : [];
  const chosen = (fields.productCodes ?? "")
    .split(",")
    .map((c) => c.trim().toUpperCase())
    .filter(Boolean);
  const productChips = (hints?.products ?? []).filter((p) => !chosen.includes(p.code));

  function fixing(name: string) {
    if (!(name in errors)) return;
    setErrors((cur) => {
      const next = { ...cur };
      delete next[name];
      return next;
    });
    notify.dismiss(FIX_TOAST);
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input: Record<string, string> = {
      accountId: String(fd.get("accountId") ?? ""),
      name: String(fd.get("name") ?? ""),
      amount: String(fd.get("amount") ?? ""),
      closeDate: String(fd.get("closeDate") ?? ""),
      productCodes: String(fd.get("productCodes") ?? ""),
      // E15-07: competitors are named in the deal's Competitors section, not switched on here.
      budgetConfirmed: fd.get("budgetConfirmed") ? "true" : "false",
      ...(deal ? {} : { stage: preset }),
      ...(deal && fd.has("ownerId") ? { ownerId: String(fd.get("ownerId") ?? "") } : {}),
    };
    startSaving(async () => {
      const res = deal
        ? await updateOpportunityAction(deal.id, input)
        : await createOpportunityAction(input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(deal ? "Deal saved" : "Deal added");
        onSaved(res.data);
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) {
        setView(FORM_VIEW);
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        const first = Object.keys(res.error.fields)[0];
        form.current?.querySelector<HTMLElement>(`[name="${first}"]`)?.focus();
      } else {
        notify.error(res.error.message);
      }
    });
  }

  const select =
    "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";

  // A deal needs an account, and accounts come from converting a lead: say so instead of
  // showing an empty picker on a fresh workspace.
  if (!deal && !prefill && accounts.length === 0) {
    return (
      <div data-testid="no-accounts" className="flex flex-col items-start gap-3">
        <p className="text-[15px] font-semibold">No accounts yet</p>
        <p className="text-mute text-sm">
          Every deal belongs to an account, and an account is created when you convert a qualified
          lead. Add a lead first, then convert it to open its first deal.
        </p>
        <div className="flex gap-2.5">
          <AppButton variant="secondary" onClick={onCancel}>
            Cancel
          </AppButton>
          <AppButton icon={Plus} onClick={() => router.push("/leads?view=capture")}>
            Add a lead
          </AppButton>
        </div>
      </div>
    );
  }

  return (
    <form
      ref={form}
      onSubmit={submit}
      onChange={(e) => {
        const name = e.target instanceof HTMLElement ? (e.target.getAttribute("name") ?? "") : "";
        fixing(name);
        if (name === "closeDate") setCloseHelp(undefined);
        track();
      }}
      noValidate
      className="flex flex-col gap-1"
    >
      <InputViews
        view={view}
        onViewChange={setView}
        views={
          assist
            ? [
                {
                  key: "sentence",
                  label: "Sentence",
                  icon: Sparkles,
                  content: (
                    <DealSentence
                      fields={fields}
                      accounts={accounts}
                      onApply={(values, source) => {
                        filler.apply(values, source);
                        track();
                      }}
                      onEdit={(field) => {
                        setView(FORM_VIEW);
                        requestAnimationFrame(() =>
                          form.current?.querySelector<HTMLElement>(`[name="${field}"]`)?.focus(),
                        );
                      }}
                    />
                  ),
                },
                {
                  key: "paste",
                  label: "Paste notes",
                  icon: ClipboardPaste,
                  content: (
                    <PasteView
                      placeholder="Paste call notes, an email or a WhatsApp message about the deal"
                      pending={paste.pending}
                      onText={(t) => paste.fill(t)}
                    />
                  ),
                },
              ]
            : []
        }
        form={
          <div className="flex flex-col gap-1">
            {assist && (
              <FilledNote filled={filler.filled} labels={DEAL_LABELS} onUndo={filler.undo} />
            )}
            {!deal && prefill && (
              <p
                data-testid="prefill-note"
                className="bg-soft rounded-2xl px-3.5 py-2.5 text-[13px]"
              >
                Started from a recommendation: the product and its list price are filled in. Change
                anything before you save.
              </p>
            )}
            {!deal && (
              <p className="text-mute text-sm">
                Starts in <span className="text-ink font-semibold">{STAGE_LABEL[preset]}</span>.
              </p>
            )}
            <label className="flex flex-col gap-1.5 pt-3">
              <span className={cn("text-[13px] font-semibold", errors.accountId && "text-danger")}>
                Account
              </span>
              <select
                name="accountId"
                defaultValue={deal?.account.id ?? prefill?.accountId ?? ""}
                className={cn(select, errors.accountId && "border-danger")}
              >
                <option value="">Pick the account</option>
                {deal && !accounts.some((a) => a.id === deal.account.id) && (
                  <option value={deal.account.id}>{deal.account.name}</option>
                )}
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              {errors.accountId && (
                <span className="text-danger pl-1 text-xs">{errors.accountId}</span>
              )}
            </label>
            <PillField
              name="name"
              label="Deal name"
              defaultValue={deal?.name ?? prefill?.name}
              error={errors.name}
              autoFocus={false}
            />
            <PillField
              name="amount"
              inputMode="decimal"
              label={fmt.valueLabel}
              defaultValue={
                deal ? amountText(fmt, deal.amount) : prefill ? amountText(fmt, prefill.amount) : ""
              }
              error={errors.amount}
            />
            {assist && hints?.amount && (
              <Suggestions
                title={`Similar deals: ${cur}${kw(hints.amount.low)} to ${cur}${kw(hints.amount.high)}`}
              >
                <SuggestionChip
                  onPick={() => setField("amount", String(hints.amount!.typical))}
                  label={`Use the typical value, ${cur}${kw(hints.amount.typical)}`}
                >
                  Use {cur}
                  {kw(hints.amount.typical)}
                </SuggestionChip>
              </Suggestions>
            )}
            <PillField
              name="closeDate"
              type="date"
              label="Expected close"
              defaultValue={deal ? deal.closeDate.toISOString().slice(0, 10) : ""}
              error={errors.closeDate}
              help={assist ? closeHelp : undefined}
            />
            <PillField
              name="productCodes"
              label="Products (optional, comma separated)"
              defaultValue={(deal?.productCodes ?? prefill?.productCodes ?? []).join(", ")}
              error={errors.productCodes}
            />
            {assist && productChips.length > 0 && (
              <Suggestions title="Recommended for this account:">
                {productChips.map((p) => (
                  <SuggestionChip
                    key={p.code}
                    label={`Add ${p.name}`}
                    onPick={() => setField("productCodes", [...chosen, p.code].join(", "))}
                  >
                    + {p.name}
                  </SuggestionChip>
                ))}
              </Suggestions>
            )}
            {deal && owners.length > 0 && (
              <label className="flex flex-col gap-1.5 pt-3">
                <span className={cn("text-[13px] font-semibold", errors.ownerId && "text-danger")}>
                  Owner
                </span>
                <select
                  name="ownerId"
                  defaultValue={deal.ownerId}
                  className={cn(select, errors.ownerId && "border-danger")}
                >
                  {!owners.some((o) => o.id === deal.ownerId) && (
                    <option value={deal.ownerId}>{deal.owner}</option>
                  )}
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
                {errors.ownerId ? (
                  <span className="text-danger pl-1 text-xs">{errors.ownerId}</span>
                ) : (
                  <span className="text-mute pl-1 text-xs">The new owner is notified.</span>
                )}
              </label>
            )}
            <div className="flex flex-col gap-2 pt-3 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="budgetConfirmed"
                  defaultChecked={deal?.budgetConfirmed}
                  className="accent-ink size-4"
                />
                Budget confirmed
              </label>
            </div>
            <CustomFieldInputs entity="OPPORTUNITY" values={deal?.customFields} errors={errors} />
            {assist && <FormChecks checks={checks} />}
          </div>
        }
      />
      {assist && (
        <BrutusAsksMissing
          fields={fields}
          accounts={accounts}
          onSet={(field, value) => {
            const el = form.current?.elements.namedItem(field);
            if (el instanceof HTMLInputElement || el instanceof HTMLSelectElement)
              setFieldValue(el, value);
            track();
          }}
          onApply={(values, source) => {
            filler.apply(values, source);
            track();
          }}
        />
      )}
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          Save deal
        </AppButton>
      </DrawerActions>
    </form>
  );
}

const ACTIVITY_LABEL = { NOTE: "Note", CALL: "Call", MEETING: "Meeting" } as const;
const ACTIVITY_TOAST = "activity-form-errors";

/** Log a note, call or meeting (E1-06); it lands here and on the account's timeline. */
function ActivityForm({
  dealId,
  contacts,
  onDone,
}: {
  dealId: string;
  contacts: { id: string; name: string }[];
  onDone: () => void;
}) {
  const [type, setType] = useState<(typeof ACTIVITY_TYPES)[number]>("NOTE");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSaving] = useTransition();
  const today = useFormat().isoDate(new Date());

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input = {
      type,
      title: String(fd.get("title") ?? ""),
      body: String(fd.get("body") ?? ""),
      contactId: String(fd.get("contactId") ?? ""),
      occurredAt: String(fd.get("occurredAt") ?? ""),
    };
    startSaving(async () => {
      const res = await logActivityAction(dealId, input);
      if (res.ok) {
        notify.dismiss(ACTIVITY_TOAST);
        notify.success(`${ACTIVITY_LABEL[type]} logged`);
        onDone();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) notify.error("Fix the highlighted fields", { id: ACTIVITY_TOAST });
      else notify.error(res.error.message);
    });
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label="Log activity"
      className="bg-soft flex flex-col gap-1 rounded-[22px] p-3"
    >
      <div role="radiogroup" aria-label="Type" className="flex gap-1.5">
        {ACTIVITY_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            role="radio"
            aria-checked={type === t}
            onClick={() => setType(t)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-[13px] transition-colors",
              type === t ? "bg-ink text-shell border-ink" : "bg-card border-line hover:border-ink",
            )}
          >
            {ACTIVITY_LABEL[t]}
          </button>
        ))}
      </div>
      {errors.type && <p className="text-danger text-xs">{errors.type}</p>}
      <PillField name="title" label="What happened" error={errors.title} autoFocus />
      <label className="flex flex-col gap-1.5 pt-3 text-[13px] font-semibold">
        Notes (optional)
        <textarea
          name="body"
          rows={2}
          maxLength={4000}
          className="bg-card border-line focus:border-ink rounded-[16px] border px-3.5 py-2.5 text-sm font-normal outline-none"
        />
      </label>
      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.contactId && "text-danger")}>
          With (optional)
        </span>
        <select
          name="contactId"
          defaultValue=""
          className="bg-card focus:border-ink h-[46px] rounded-full border-[1.5px] border-transparent px-4 text-sm outline-none"
        >
          <option value="">No one in particular</option>
          {contacts.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {errors.contactId && <span className="text-danger pl-1 text-xs">{errors.contactId}</span>}
      </label>
      <PillField
        name="occurredAt"
        type="date"
        label="When"
        defaultValue={today}
        max={today}
        error={errors.occurredAt}
      />
      <div className="mt-3 flex gap-2">
        <AppButton type="submit" size="sm" loading={saving}>
          Save activity
        </AppButton>
        <AppButton type="button" size="sm" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
      </div>
    </form>
  );
}
