"use client";

import {
  useIndustry,
  useOrganisationFieldWord,
  useWord,
} from "@/components/industry/industry-provider";
import { useEffect, useOptimistic, useRef, useState, useTransition, type MouseEvent } from "react";
import { Inbox, MessageSquare, Mic, Phone, Plus } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";

import { FilledNote, FormChecks, readFields, useFill } from "@/components/assist/form-assist";
import {
  DropView,
  FORM_VIEW,
  InputViews,
  TalkView,
  useAssistFill,
  useSpeechSupported,
} from "@/components/assist/input-views";
import { CallListButton } from "@/components/calls/call-dialog";
import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ExportCsvButton } from "@/components/shared/export-csv-button";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer, DockedSplit, DrawerActions } from "@/components/shared/docked-drawer";
import { FilterBar, type FilterGroup } from "@/components/shared/filter-bar";
import {
  EmptyState,
  ErrorState,
  GhostRows,
  LoadingVeil,
  NoResults,
} from "@/components/shared/page-states";
import { Pagination } from "@/components/shared/pagination";
import { SectorName, useSectors } from "@/components/sectors/sectors-provider";
import { useFormat } from "@/components/shared/organisation-locale";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { NextStepLine } from "@/components/tasks/next-step";
import { FilesPanel } from "@/components/files/files-panel";
import { NextActionCard } from "@/components/nextaction/next-action-card";
import { TasksPanel } from "@/components/tasks/tasks-panel";
import { VisitsPanel } from "@/components/sitevisits/visits-panel";
import { cn } from "@/lib/utils";
import { leadHintsAction, readCardAction } from "@/modules/assist/actions";
import { leadChecks } from "@/modules/assist/service";
import { LEAD_FIELDS, type DuplicateHint, type LeadFields } from "@/modules/assist/types";
import { formatPhone } from "@/modules/accounts/phone";
import {
  convertLeadAction,
  createLeadAction,
  nurtureLeadAction,
  resumeLeadAction,
  updateLeadAction,
} from "@/modules/pipeline/actions";
import { canNurture, defaultRevisitDate } from "@/modules/pipeline/nurture";
import { accountForConvert, leadAge, leadListToQuery } from "@/modules/pipeline/service";
import { CHANNEL_LABEL } from "@/modules/pipeline/intake/types";
import { offeredSectors, sectorFilterOptions, sectorOptionLabel } from "@/modules/sectors/service";
import type { SectorOption } from "@/modules/sectors/types";
import {
  EDITABLE_LEAD_STATUSES,
  LEAD_CHANNELS,
  LEAD_STATUS_LABEL,
  WORKED_LEAD_STATUSES,
  LEAD_KIND_LABEL,
  OPEN_LEAD_STATUSES,
  type LeadListParams,
  type LeadListResult,
  type LeadRow,
} from "@/modules/pipeline/types";

import { CustomFieldInputs } from "@/components/customfields/custom-field-inputs";
import { CustomFieldValues } from "@/components/customfields/custom-field-values";
import { useCustomFields } from "@/components/customfields/custom-fields-provider";
import {
  CustomColumnsPicker,
  customColumns,
  customFilterGroups,
  customSelected,
  nextCustomFilter,
} from "@/components/customfields/custom-list";
import { DuplicateWarning } from "@/components/duplicates/duplicate-warning";
import { checkDuplicatesAction, fillBlanksAction } from "@/modules/duplicates/actions";
import type { DuplicateMatch } from "@/modules/duplicates/queries";

import { LeadReach } from "./lead-reach";
import { ImportLeadsDialog } from "./import-leads-dialog";
import { TriageFact } from "./triage-fact";

/** The filters; the sector list is the organisation's own (E12-15). */
const groups = (sectors: readonly SectorOption[]): FilterGroup[] => [
  {
    key: "status",
    label: "Status",
    options: WORKED_LEAD_STATUSES.map((v) => ({ value: v, label: LEAD_STATUS_LABEL[v] })),
  },
  {
    key: "sector",
    label: "Sector",
    options: sectorFilterOptions(sectors),
  },
  {
    key: "channel",
    label: "Came in via",
    options: LEAD_CHANNELS.map((v) => ({ value: v, label: CHANNEL_LABEL[v] })),
  },
];

/** "Website form", "Email", ...: shown on leads that came in on their own (E9-09). */
function ChannelPill({ lead }: { lead: Pick<LeadRow, "channel"> }) {
  if (lead.channel === "MANUAL") return <span className="text-mute">By hand</span>;
  return <Pill>{CHANNEL_LABEL[lead.channel]}</Pill>;
}

const COLUMNS: Column<LeadRow>[] = [
  {
    key: "company",
    header: "Company",
    cell: (r) => (
      <span className="min-w-0 leading-tight">
        <span data-lead-company className="block truncate">
          {r.company}
        </span>
        <span className="text-mute block text-xs font-normal">{r.contactName}</span>
      </span>
    ),
  },
  {
    key: "status",
    header: "Status",
    cell: (r) => <Pill strong={r.status === "QUALIFIED"}>{LEAD_STATUS_LABEL[r.status]}</Pill>,
  },
  { key: "sector", header: "Sector", cell: (r) => <SectorName sector={r.sector} /> },
  {
    key: "nextStep",
    header: "Next step",
    lowPriority: true,
    // A closed lead needs no follow-up, so it gets no chip.
    cell: (r) =>
      r.nextStep || OPEN_LEAD_STATUSES.includes(r.status) ? (
        <NextStepLine step={r.nextStep} className="max-w-[220px]" />
      ) : (
        "-"
      ),
  },
  {
    key: "channel",
    header: "Came in via",
    lowPriority: true,
    cell: (r) => <ChannelPill lead={r} />,
  },
  { key: "source", header: "Source", lowPriority: true, cell: (r) => r.source ?? "-" },
  {
    key: "reach",
    header: "Reach",
    lowPriority: true,
    cell: (r) => <QuickReach lead={r} />,
  },
  { key: "owner", header: "Owner", lowPriority: true, cell: (r) => r.owner ?? "Unassigned" },
  {
    key: "age",
    header: "Age",
    numeric: true,
    cell: (r) => <Age createdAt={r.createdAt} />,
  },
];

/**
 * Call or text a lead straight from its row, on the rep's own phone (like the dashboard's
 * contact list). Messages sent from the platform are in the lead's drawer, under Reach out.
 */
function QuickReach({ lead }: { lead: Pick<LeadRow, "phone" | "contactName"> }) {
  if (!lead.phone) return <span className="text-mute">-</span>;
  const tel = lead.phone.replace(/\s+/g, "");
  const stop = (e: MouseEvent) => e.stopPropagation();
  const chip = "bg-soft hover:bg-ink hover:text-shell grid size-8 place-items-center rounded-full";
  return (
    <span className="flex gap-1.5">
      <a
        href={`tel:${tel}`}
        onClick={stop}
        aria-label={`Call ${lead.contactName}`}
        className={chip}
      >
        <Phone className="size-4" aria-hidden />
      </a>
      <a
        href={`sms:${tel}`}
        onClick={stop}
        aria-label={`Text ${lead.contactName}`}
        className={chip}
      >
        <MessageSquare className="size-4" aria-hidden />
      </a>
    </span>
  );
}

/** How old a lead is, with when it came in (in the organisation's time zone) in a tooltip. */
function Age({ createdAt }: { createdAt: Date | string }) {
  const fmt = useFormat();
  return <span title={fmt.dateTime(createdAt)}>{leadAge(new Date(createdAt))}</span>;
}
/** A revisit date, in the organisation's time zone (E12-16). */
function RevisitDate({ at }: { at: Date | string }) {
  return <>{useFormat().date(at)}</>;
}

/** The nurture view (E14-08): when each parked lead comes back, soonest first; sortable. */
const REVISIT_COLUMN: Column<LeadRow> = {
  key: "revisit",
  header: "Revisit",
  sortKey: "revisit",
  cell: (r) =>
    r.revisitAt ? (
      <span data-revisit title={r.nurtureReason ?? undefined}>
        <RevisitDate at={r.revisitAt} />
      </span>
    ) : (
      "-"
    ),
};
/** In the nurture view the revisit date takes the place of the next step and the age. */
const NURTURE_COLUMNS: Column<LeadRow>[] = [
  ...COLUMNS.filter((c) => c.key === "company" || c.key === "status"),
  REVISIT_COLUMN,
  ...COLUMNS.filter((c) => !["company", "status", "nextStep", "age"].includes(c.key)),
];

export type LeadState = LeadRow | null | "error";

/** The leads list and its drawer (E1-01). All state lives in the URL. */
export function LeadsList({
  params,
  result,
  openId,
  lead,
  canCreate,
  canEdit,
  accounts,
  owners,
  fill = null,
}: {
  params: LeadListParams;
  result: LeadListResult;
  openId: string | null;
  lead: LeadState;
  canCreate: boolean;
  canEdit: boolean;
  accounts: { id: string; name: string }[];
  /** Users a manager or admin may assign; empty hides the Owner field. */
  owners: { id: string; name: string }[];
  /** Values from Brutus's confirm card for the new-lead form (E5-13). */
  fill?: Record<string, string> | null;
}) {
  const w = useWord();
  const orgWord = useOrganisationFieldWord();
  const router = useRouter();
  const pathname = usePathname();
  const { options: sectors } = useSectors();
  const [pending, startTransition] = useTransition();
  const [drawerPending, startDrawer] = useTransition();
  const [view, setView] = useOptimistic(params);
  const [openView, setOpenView] = useOptimistic(openId);

  function href(list: LeadListParams, open: string | null) {
    const query = leadListToQuery(list);
    if (open) query.open = open;
    const qs = new URLSearchParams(query).toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }
  // The latest list and drawer the user asked for, updated at once. Closing the drawer and
  // changing a filter are separate navigations; each must build on the other's newest value,
  // not on a render that is about to be replaced, or one undoes the other.
  const latest = useRef({ view: params, open: openId });
  const seen = useRef({ params, openId });
  if (seen.current.params !== params || seen.current.openId !== openId) {
    seen.current = { params, openId };
    latest.current = { view: params, open: openId };
  }
  function go(next: Partial<LeadListParams>, keepPage = false) {
    const base = latest.current.view;
    const merged = { ...base, ...next, page: keepPage ? (next.page ?? base.page) : 1 };
    latest.current = { ...latest.current, view: merged };
    const url = href(merged, latest.current.open);
    startTransition(() => {
      setView(merged);
      router.replace(url, { scroll: false });
    });
  }
  function setOpen(id: string | null) {
    // A second click on the record that is already opening must not start the navigation
    // again: on a slow server each restart cancels the one in flight and the drawer never opens.
    if (id !== null && id === latest.current.open) return;
    latest.current = { ...latest.current, open: id };
    const url = href(latest.current.view, id);
    startDrawer(() => {
      setOpenView(id);
      router.replace(url, { scroll: false });
    });
  }
  const clearAll = () =>
    go({ q: "", status: [], sector: [], channel: [], sort: undefined, cf: undefined });
  // E18-03: the organisation's custom fields as filters and optional columns.
  const cfDefs = useCustomFields("LEAD");
  const nurtureView = view.status.length === 1 && view.status[0] === "NURTURE";
  const nurturing = result.nurturing ?? 0;
  const isNew = openView === "new";
  const loadingDrawer = drawerPending && openView !== openId;
  const current = !isNew && lead && lead !== "error" && !loadingDrawer ? lead : null;

  return (
    <DockedSplit>
      <section className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]">
        {result.grandTotal === 0 ? (
          <EmptyState
            title={`No ${w("lead", { plural: true, lower: true })} yet`}
            text="Add the first one: a company, a contact and where they came from."
            actions={
              canCreate && (
                <>
                  <AppButton
                    variant="hero"
                    icon={Plus}
                    onClick={() => router.push("/leads?view=capture")}
                  >
                    {`Add ${w("lead", { lower: true })}`}
                  </AppButton>
                  <ImportLeadsDialog />
                </>
              )
            }
          />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-start gap-2">
              {/* basis 320px: on a phone the filters take the row and the button wraps below */}
              <div className="min-w-0 flex-[1_1_320px]">
                <FilterBar
                  searchLabel={`Search ${w("lead", { plural: true, lower: true })}`}
                  searchPlaceholder="Search company, contact or email"
                  search={view.q}
                  onSearchChange={(q) => go({ q })}
                  groups={[
                    ...groups(sectors).map((g) =>
                      g.key === "sector" ? { ...g, label: w("sector") } : g,
                    ),
                    ...customFilterGroups(cfDefs),
                  ]}
                  selected={{
                    status: view.status,
                    sector: view.sector,
                    channel: view.channel ?? [],
                    ...customSelected(view.cf),
                  }}
                  onSelectedChange={(key, values) => {
                    const cf = nextCustomFilter(view.cf, key, values);
                    go(cf ? { cf } : { [key]: values });
                  }}
                  shown={result.total}
                  total={result.grandTotal}
                  onClearAll={clearAll}
                >
                  <CustomColumnsPicker
                    defs={cfDefs}
                    selected={view.cols ?? []}
                    onChange={(cols) => go({ cols }, true)}
                  />
                </FilterBar>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <ExportCsvButton entity="leads" query={leadListToQuery(view)} />
                <CallListButton source="leads" params={{ q: view.q, status: view.status }} />
                {canCreate && <ImportLeadsDialog />}
                {canCreate && (
                  <AppButton
                    variant="hero"
                    icon={Plus}
                    onClick={() => router.push("/leads?view=capture")}
                  >
                    {`Add ${w("lead", { lower: true })}`}
                  </AppButton>
                )}
              </div>
            </div>

            {nurturing > 0 && !nurtureView && (
              <p className="text-mute text-sm">
                {nurturing} {nurturing === 1 ? "lead is" : "leads are"} being nurtured and not shown
                here.{" "}
                <button
                  type="button"
                  onClick={() => go({ status: ["NURTURE"], sort: undefined })}
                  className="text-ink font-semibold underline underline-offset-2"
                >
                  Show nurtured leads
                </button>
              </p>
            )}
            {nurtureView && (
              <p className="text-mute text-sm">
                Nurtured leads, soonest revisit first. Each returns to the list on its date, or as
                soon as the person writes back.{" "}
                <button
                  type="button"
                  onClick={() => go({ status: [], sort: undefined })}
                  className="text-ink font-semibold underline underline-offset-2"
                >
                  Back to open leads
                </button>
              </p>
            )}

            <LoadingVeil loading={pending} label="Loading leads">
              {result.total === 0 ? (
                <NoResults
                  title={`No ${w("lead", { plural: true, lower: true })} match`}
                  text={
                    params.q
                      ? `Nothing matches "${params.q}" with these filters. Try a company, contact or email.`
                      : "No lead matches these filters."
                  }
                  onClear={clearAll}
                />
              ) : (
                <DataTable
                  label="Leads"
                  rows={result.rows}
                  columns={[
                    ...(nurtureView ? NURTURE_COLUMNS : COLUMNS).map((c) =>
                      c.key === "sector"
                        ? { ...c, header: w("sector") }
                        : c.key === "company"
                          ? { ...c, header: orgWord }
                          : c,
                    ),
                    ...customColumns<LeadRow>(cfDefs, view.cols),
                  ]}
                  sort={
                    nurtureView
                      ? { key: "revisit", dir: view.sort === "-revisit" ? "desc" : "asc" }
                      : undefined
                  }
                  onSortChange={() =>
                    go({ sort: view.sort === "-revisit" ? "revisit" : "-revisit" })
                  }
                  getRowId={(r) => r.id}
                  openId={openView}
                  onRowClick={(r) => setOpen(r.id)}
                  compact={!!openView}
                />
              )}
            </LoadingVeil>

            <Pagination
              page={result.page}
              pageCount={result.pageCount}
              onPageChange={(page) => go({ page }, true)}
            />
          </div>
        )}
      </section>

      <DockedDrawer
        open={!!openView}
        onClose={() => setOpen(null)}
        title={isNew ? `New ${w("lead", { lower: true })}` : (current?.company ?? w("lead"))}
        subtitle={
          current ? `${current.contactName} · ${LEAD_STATUS_LABEL[current.status]}` : undefined
        }
      >
        {loadingDrawer ? (
          <GhostRows count={4} />
        ) : lead === "error" && !isNew ? (
          <ErrorState
            title="This lead didn't load"
            text="Try again in a moment."
            onRetry={() => router.refresh()}
          />
        ) : !isNew && !current ? (
          <EmptyState
            title="Lead not available"
            text="It may have been removed, or it belongs to another team."
            actions={null}
          />
        ) : canEdit ? (
          <LeadEditor
            key={openView ?? "none"}
            lead={current}
            accounts={accounts}
            owners={owners}
            fill={isNew ? fill : null}
            onDone={() => setOpen(null)}
            onConverted={(oppId) => router.push(`/pipeline?open=${oppId}`)}
          />
        ) : (
          current && (
            <div className="flex flex-col gap-4">
              <LeadDetails lead={current} />
              <LeadReach key={`reach-${current.id}`} leadId={current.id} />
              <VisitsPanel key={`visits-${current.id}`} type="lead" id={current.id} />
              <NextActionCard key={`nba-${current.id}`} type="lead" id={current.id} />
              <TasksPanel key={`tasks-${current.id}`} type="lead" id={current.id} />
              <FilesPanel key={`files-${current.id}`} type="lead" id={current.id} />
            </div>
          )
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

function LeadDetails({ lead }: { lead: LeadRow }) {
  const w = useWord();
  const fmt = useFormat();
  const rows: [string, React.ReactNode][] = [
    ["Contact", lead.contactName],
    ["Email", lead.email],
    ["Phone", lead.phone && formatPhone(lead.phone)],
    [w("sector"), lead.sector && <SectorName sector={lead.sector} />],
    ["Came in via", CHANNEL_LABEL[lead.channel]],
    ["Triage", lead.triage && <TriageFact triage={lead.triage} />],
    ["Kind", !lead.kind || lead.kind === "NEW_BUSINESS" ? null : LEAD_KIND_LABEL[lead.kind]],
    [w("account"), lead.account?.name ?? null],
    ["Contract", lead.contract?.title ?? null],
    ["Source", lead.source],
    ["Owner", lead.owner ?? "Unassigned"],
    [
      "Nurture",
      lead.status === "NURTURE" && lead.revisitAt
        ? `Until ${fmt.date(lead.revisitAt)}${lead.nurtureReason ? `: ${lead.nurtureReason}` : ""}`
        : null,
    ],
    ["Notes", lead.notes],
  ];
  return (
    <dl className="grid gap-3 text-sm">
      {rows
        .filter(([, v]) => v)
        .map(([k, v]) => (
          <div key={k}>
            <dt className="text-mute text-xs">{k}</dt>
            <dd className="whitespace-pre-line">{v}</dd>
          </div>
        ))}
      <CustomFieldValues entity="LEAD" values={lead.customFields} bare />
      {lead.convertedOpportunityId ? (
        <p className="text-sm">
          Converted.{" "}
          <a
            href={`/pipeline?open=${lead.convertedOpportunityId}`}
            className="font-semibold underline underline-offset-2"
          >
            Open the deal
          </a>
        </p>
      ) : (
        <p className="text-mute text-xs">Only the owner or a manager can change this lead.</p>
      )}
    </dl>
  );
}

const FIX_TOAST = "lead-form-errors";

const LEAD_LABELS: Record<string, string> = {
  company: "Company",
  contactName: "Contact name",
  email: "Email",
  phone: "Phone",
  source: "Source",
  sector: "Sector",
  notes: "Notes",
};

function LeadForm({
  lead,
  owners,
  fill = null,
  onDone,
  onCancel,
}: {
  lead: LeadRow | null;
  owners: { id: string; name: string }[];
  fill?: Record<string, string> | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const w = useWord();
  const orgWord = useOrganisationFieldWord();
  const servesPeople = useIndustry().serves === "PEOPLE";
  const form = useRef<HTMLFormElement>(null);
  const { options: sectors } = useSectors();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<string>(lead?.status ?? "NEW");
  const [saving, startSaving] = useTransition();
  const nurtured = lead?.status === "NURTURE";
  // E18-04: a new lead that looks like an existing one is held until the user chooses.
  const [dupes, setDupes] = useState<{
    matches: DuplicateMatch[];
    input: Record<string, string>;
  } | null>(null);
  const createAnyway = useRef(false);
  // Smart forms (E5-11 to E5-14), for a new lead only.
  const assist = !lead;
  const filler = useFill(form, LEAD_FIELDS);
  const [fields, setFields] = useState<LeadFields>({});
  const [duplicates, setDuplicates] = useState<DuplicateHint[]>([]);
  const company = fields.company ?? "";
  const email = fields.email ?? "";

  useEffect(() => {
    if (!assist) return;
    if (fill && Object.keys(fill).length) filler.apply(fill, "proposal");
    setFields(readFields(form.current, LEAD_FIELDS));
    // Once, on open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The duplicate check, a moment after the company or email stops changing.
  useEffect(() => {
    if (!assist) return;
    if (company.trim().length < 3 && !email.includes("@")) {
      setDuplicates([]);
      return;
    }
    let live = true;
    const timer = setTimeout(() => {
      leadHintsAction({ company, email }).then((res) => {
        if (live && res.ok) setDuplicates(res.data.duplicates);
      });
    }, 400);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [assist, company, email]);

  const checks = assist ? leadChecks(fields, duplicates) : [];
  const [view, setView] = useState<string>(assist ? "drop" : FORM_VIEW);
  const speech = useSpeechSupported();
  const [reading, startReading] = useTransition();
  const showFilled = (values: Record<string, string>, source: "brutus" | "rules") => {
    filler.apply(values, source);
    setFields(readFields(form.current, LEAD_FIELDS));
    setView(FORM_VIEW);
  };
  const ai = useAssistFill("lead", showFilled);
  function readPhoto(dataUrl: string) {
    startReading(async () => {
      const res = await readCardAction(dataUrl);
      if (!res.ok) return void notify.error(res.error.message);
      showFilled(res.data.values, "brutus");
    });
  }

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
    const input = {
      ...(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>),
      // A nurtured lead keeps its status through an edit; the server holds it there.
      status: nurtured ? "" : status,
    };
    startSaving(async () => {
      if (!lead && !createAnyway.current) {
        const check = await checkDuplicatesAction("LEAD", input).catch(() => null);
        if (check?.ok && check.data.length > 0) {
          setDupes({ matches: check.data, input });
          return;
        }
      }
      createAnyway.current = false;
      setDupes(null);
      const res = lead ? await updateLeadAction(lead.id, input) : await createLeadAction(input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(lead ? "Lead saved" : "Lead added");
        // The action revalidates /leads; its response carries the fresh list, so no refresh.
        onDone();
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

  return (
    <form
      ref={form}
      onSubmit={submit}
      onChange={(e) => {
        fixing(e.target instanceof HTMLElement ? (e.target.getAttribute("name") ?? "") : "");
        if (assist) setFields(readFields(form.current, LEAD_FIELDS));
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
                  key: "drop",
                  label: "Drop anything",
                  icon: Inbox,
                  content: (
                    <DropView
                      hint="A business card photo, an email or notes"
                      pending={ai.pending || reading}
                      onText={(t) => ai.fill(t)}
                      onImage={readPhoto}
                    />
                  ),
                },
                {
                  key: "talk",
                  label: "Talk",
                  icon: Mic,
                  available: speech,
                  content: (
                    <TalkView
                      hint="Say who you met, the company, and how to reach them"
                      pending={ai.pending}
                      onText={(t) => ai.fill(t)}
                    />
                  ),
                },
              ]
            : []
        }
        form={
          <div className="flex flex-col gap-1">
            {assist && (
              <FilledNote filled={filler.filled} labels={LEAD_LABELS} onUndo={filler.undo} />
            )}
            {/* E21-01: a people-only organisation files the lead under the person's name. */}
            {servesPeople ? (
              <input type="hidden" name="company" value="" />
            ) : (
              <PillField
                name="company"
                label={orgWord}
                defaultValue={lead?.company}
                error={errors.company}
              />
            )}
            <PillField
              name="contactName"
              label={servesPeople ? "Name" : "Contact name"}
              defaultValue={lead?.contactName}
              error={errors.contactName}
            />
            <PillField
              name="email"
              type="email"
              label="Email (optional)"
              defaultValue={lead?.email ?? ""}
              error={errors.email}
            />
            <PillField
              name="phone"
              type="tel"
              label="Phone (optional)"
              defaultValue={lead?.phone ? formatPhone(lead.phone) : ""}
              error={errors.phone}
            />
            <PillField
              name="source"
              label="Source (optional)"
              defaultValue={lead?.source ?? ""}
              error={errors.source}
            />

            <label className="flex flex-col gap-1.5 pt-3">
              <span className={cn("text-[13px] font-semibold", errors.sector && "text-danger")}>
                {w("sector")} (optional)
              </span>
              <select
                name="sector"
                defaultValue={lead?.sector ?? ""}
                className={cn(
                  "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none",
                  errors.sector && "border-danger",
                )}
              >
                <option value="">Not set</option>
                {offeredSectors(sectors, lead?.sector).map((s) => (
                  <option key={s.key} value={s.key}>
                    {sectorOptionLabel(s)}
                  </option>
                ))}
              </select>
              {errors.sector && <span className="text-danger pl-1 text-xs">{errors.sector}</span>}
            </label>

            {owners.length > 0 && (
              <label className="flex flex-col gap-1.5 pt-3">
                <span className={cn("text-[13px] font-semibold", errors.ownerId && "text-danger")}>
                  Owner
                </span>
                <select
                  name="ownerId"
                  defaultValue={lead?.ownerId ?? ""}
                  onChange={() => fixing("ownerId")}
                  className={cn(
                    "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none",
                    errors.ownerId && "border-danger",
                  )}
                >
                  <option value="">Unassigned (in the pool)</option>
                  {owners.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
                {errors.ownerId && (
                  <span className="text-danger pl-1 text-xs">{errors.ownerId}</span>
                )}
              </label>
            )}

            <CustomFieldInputs entity="LEAD" values={lead?.customFields} errors={errors} />

            <div
              role="radiogroup"
              aria-label="Status"
              hidden={nurtured}
              className={cn("flex-col gap-1.5 pt-3", nurtured ? "hidden" : "flex")}
            >
              <span className={cn("text-[13px] font-semibold", errors.status && "text-danger")}>
                Status
              </span>
              <div className="flex flex-wrap gap-1.5">
                {EDITABLE_LEAD_STATUSES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={status === s}
                    onClick={() => {
                      setStatus(s);
                      fixing("status");
                    }}
                    className={cn(
                      "h-9 rounded-full px-3.5 text-sm font-semibold transition-colors",
                      status === s ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                    )}
                  >
                    {LEAD_STATUS_LABEL[s]}
                  </button>
                ))}
              </div>
              {errors.status && <span className="text-danger pl-1 text-xs">{errors.status}</span>}
            </div>

            <label className="flex flex-col gap-1.5 pt-3">
              <span className="text-[13px] font-semibold">Notes (optional)</span>
              <textarea
                name="notes"
                rows={3}
                defaultValue={lead?.notes ?? ""}
                className="bg-soft focus:border-ink focus:bg-card rounded-[22px] border-[1.5px] border-transparent px-[18px] py-3 text-[15px] outline-none"
              />
            </label>

            {dupes && (
              <DuplicateWarning
                kind="lead"
                matches={dupes.matches}
                busy={saving}
                onFill={(id) =>
                  startSaving(async () => {
                    const res = await fillBlanksAction("LEAD", id, dupes.input).catch(() => null);
                    if (!res?.ok) {
                      notify.error(res?.error.message ?? "The details weren't added. Try again.");
                      return;
                    }
                    notify.success(
                      res.data.filled.length
                        ? "Details added to the existing lead"
                        : "The existing lead already has those details",
                    );
                    setDupes(null);
                    onDone();
                  })
                }
                onCreateAnyway={() => {
                  createAnyway.current = true;
                  form.current?.requestSubmit();
                }}
              />
            )}

            {assist && <FormChecks checks={checks} />}
          </div>
        }
      />
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" variant="primary" loading={saving}>
          {saving ? "Saving…" : `Save ${w("lead", { lower: true })}`}
        </AppButton>
      </DrawerActions>
    </form>
  );
}

/** An existing lead's drawer: edit it, or convert it to an account and a deal (E1-02). */
function LeadEditor({
  lead,
  accounts,
  owners,
  fill = null,
  onDone,
  onConverted,
}: {
  lead: LeadRow | null;
  accounts: { id: string; name: string }[];
  owners: { id: string; name: string }[];
  fill?: Record<string, string> | null;
  onDone: () => void;
  onConverted: (opportunityId: string) => void;
}) {
  const [converting, setConverting] = useState(false);
  if (!lead) {
    return <LeadForm lead={null} owners={owners} fill={fill} onDone={onDone} onCancel={onDone} />;
  }
  if (converting) {
    return (
      <ConvertForm
        lead={lead}
        accounts={accounts}
        onConverted={onConverted}
        onCancel={() => setConverting(false)}
      />
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <AppButton variant="hero" onClick={() => setConverting(true)}>
        Convert to opportunity
      </AppButton>
      {lead.channel !== "MANUAL" && (
        <p className="text-mute flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <span className="whitespace-nowrap">Came in via</span>
          <ChannelPill lead={lead} />
          <span>Their message is in the notes.</span>
        </p>
      )}
      {lead.triage && (
        <div className="text-sm">
          <p className="text-mute text-xs">Triage</p>
          <TriageFact triage={lead.triage} />
        </div>
      )}
      <NurtureControls key={`nurture-${lead.id}-${lead.status}`} lead={lead} />
      <LeadReach key={`reach-${lead.id}`} leadId={lead.id} />
      <VisitsPanel key={`visits-${lead.id}`} type="lead" id={lead.id} />
      <NextActionCard key={`nba-${lead.id}`} type="lead" id={lead.id} />
      <TasksPanel key={`tasks-${lead.id}`} type="lead" id={lead.id} />
      <FilesPanel key={`files-${lead.id}`} type="lead" id={lead.id} />
      <LeadForm lead={lead} owners={owners} onDone={onDone} onCancel={onDone} />
    </div>
  );
}

const NURTURE_TOAST = "nurture-form-errors";

/**
 * Nurture (E14-08): park a lead that is not ready to buy until a date, in place of
 * disqualifying it; a parked lead shows when it returns and can be brought back now.
 */
function NurtureControls({ lead }: { lead: LeadRow }) {
  const fmt = useFormat();
  const [open, setOpen] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, startBusy] = useTransition();

  if (lead.status === "NURTURE") {
    return (
      <section
        aria-label="Nurture"
        className="border-line flex flex-col gap-2 rounded-[22px] border p-3"
      >
        <p className="text-sm font-semibold">
          Being nurtured until {lead.revisitAt ? fmt.date(lead.revisitAt) : "a date not set"}
        </p>
        <p className="text-mute text-sm">
          {lead.nurtureReason ? `Why: ${lead.nurtureReason}. ` : ""}
          It is off the leads list until then, and returns by itself with a task for its owner.
        </p>
        <div>
          <AppButton
            size="sm"
            variant="secondary"
            loading={busy}
            onClick={() =>
              startBusy(async () => {
                const res = await resumeLeadAction(lead.id);
                if (res.ok) notify.success("Lead brought back");
                else notify.error(res.error.message);
              })
            }
          >
            Bring back now
          </AppButton>
        </div>
      </section>
    );
  }
  if (!canNurture(lead.status)) return null;
  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <AppButton size="sm" variant="tertiary" onClick={() => setOpen(true)}>
          Not ready yet? Nurture
        </AppButton>
        <span className="text-mute text-xs">Parks the lead until a date you pick.</span>
      </div>
    );
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    startBusy(async () => {
      const res = await nurtureLeadAction(lead.id, input);
      if (res.ok) {
        notify.dismiss(NURTURE_TOAST);
        notify.success("Lead parked for nurture");
        setOpen(false);
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) notify.error("Fix the highlighted fields", { id: NURTURE_TOAST });
      else notify.error(res.error.message);
    });
  }

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label="Nurture lead"
      className="bg-soft flex flex-col gap-1 rounded-[22px] p-3"
    >
      <p className="text-sm">
        The lead leaves the list and comes back on the date below with a task for its owner, or
        sooner if the person writes back.
      </p>
      <PillField
        name="revisitDate"
        type="date"
        label="Come back on"
        defaultValue={defaultRevisitDate()}
        error={errors.revisitDate}
      />
      <PillField
        name="reason"
        label="Why (optional)"
        maxLength={300}
        error={errors.reason}
        help="For example: budget opens in April."
      />
      <div className="mt-3 flex gap-2">
        <AppButton type="submit" size="sm" loading={busy}>
          Park lead
        </AppButton>
        <AppButton
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => setOpen(false)}
          disabled={busy}
        >
          Cancel
        </AppButton>
      </div>
    </form>
  );
}

const CONVERT_TOAST = "convert-form-errors";

/** UX flow 1: pick or create the account, then the deal; it lands in Qualify. */
function ConvertForm({
  lead,
  accounts,
  onConverted,
  onCancel,
}: {
  lead: LeadRow;
  accounts: { id: string; name: string }[];
  onConverted: (opportunityId: string) => void;
  onCancel: () => void;
}) {
  const w = useWord();
  const { options: sectors } = useSectors();
  const fmt = useFormat();
  const match = accounts.find((a) => a.name.toLowerCase() === lead.company.toLowerCase());
  const [target, setTarget] = useState<"new" | "existing">(match ? "existing" : "new");
  // A renewal, expansion or win-back lead converts onto its own account without asking (E13-03).
  const kind = lead.kind ?? "NEW_BUSINESS";
  const fixedAccount = accountForConvert({ kind, accountId: lead.accountId ?? null });
  const dealName =
    kind === "RENEWAL" && lead.contract
      ? `Renewal: ${lead.contract.title}`.slice(0, 120)
      : lead.company;
  const dealAmount =
    kind === "RENEWAL" && lead.contract ? String(fmt.major(lead.contract.annualValue)) : undefined;
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, startSaving] = useTransition();
  const selectClass =
    "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const input = {
      accountId: fixedAccount ?? (target === "existing" ? String(fd.get("accountId") ?? "") : ""),
      sector: !fixedAccount && target === "new" ? String(fd.get("sector") ?? "") : "",
      name: String(fd.get("name") ?? ""),
      amount: String(fd.get("amount") ?? ""),
      closeDate: String(fd.get("closeDate") ?? ""),
      productCodes: String(fd.get("productCodes") ?? ""),
    };
    if (!fixedAccount && target === "existing" && !input.accountId) {
      setErrors({ accountId: "Pick the account." });
      return;
    }
    startSaving(async () => {
      const res = await convertLeadAction(lead.id, input);
      if (res.ok) {
        notify.dismiss(CONVERT_TOAST);
        notify.success("Lead converted. The deal is in Qualify.");
        onConverted(res.data.opportunityId);
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) notify.error("Fix the highlighted fields", { id: CONVERT_TOAST });
      else notify.error(res.error.message);
    });
  }

  return (
    <form onSubmit={submit} noValidate aria-label="Convert lead" className="flex flex-col gap-1">
      <p className="text-mute text-sm">
        {lead.contactName} becomes a contact at the account, and the deal starts in Qualify.
      </p>
      {fixedAccount ? (
        <div className="flex flex-col gap-1.5 pt-3">
          <span className="text-[13px] font-semibold">{w("account")}</span>
          <p className="border-ink bg-soft rounded-2xl border px-4 py-3 text-sm font-semibold">
            {LEAD_KIND_LABEL[kind]} on {lead.account?.name ?? lead.company}
            {lead.contract && (
              <span className="text-mute block text-xs font-normal">
                Contract: {lead.contract.title}
              </span>
            )}
          </p>
        </div>
      ) : (
        <>
          <div role="radiogroup" aria-label={w("account")} className="flex flex-col gap-1.5 pt-3">
            <span className="text-[13px] font-semibold">{w("account")}</span>
            {(
              [
                ["new", `New ${w("account", { lower: true })}: ${lead.company}`],
                ["existing", "An existing account"],
              ] as const
            ).map(([v, label]) => (
              <button
                key={v}
                type="button"
                role="radio"
                aria-checked={target === v}
                onClick={() => setTarget(v)}
                className={cn(
                  "rounded-2xl border px-4 py-3 text-left text-sm transition-colors",
                  target === v
                    ? "border-ink bg-soft font-semibold"
                    : "border-line hover:border-ink",
                )}
              >
                {label}
              </button>
            ))}
          </div>
          {target === "existing" ? (
            <label className="flex flex-col gap-1.5 pt-3">
              <span className={cn("text-[13px] font-semibold", errors.accountId && "text-danger")}>
                Which account
              </span>
              <select
                name="accountId"
                defaultValue={match?.id ?? ""}
                className={cn(selectClass, errors.accountId && "border-danger")}
              >
                <option value="">Pick the account</option>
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
          ) : (
            <label className="flex flex-col gap-1.5 pt-3">
              <span className={cn("text-[13px] font-semibold", errors.sector && "text-danger")}>
                Sector
              </span>
              <select
                name="sector"
                defaultValue={lead.sector ?? ""}
                className={cn(selectClass, errors.sector && "border-danger")}
              >
                <option value="">Pick a sector</option>
                {offeredSectors(sectors, lead.sector).map((s) => (
                  <option key={s.key} value={s.key}>
                    {sectorOptionLabel(s)}
                  </option>
                ))}
              </select>
              {errors.sector && <span className="text-danger pl-1 text-xs">{errors.sector}</span>}
            </label>
          )}
        </>
      )}
      <PillField name="name" label="Deal name" defaultValue={dealName} error={errors.name} />
      <PillField
        name="amount"
        inputMode="decimal"
        label={`Annual value (${fmt.symbol})`}
        defaultValue={dealAmount}
        error={errors.amount}
      />
      <PillField name="closeDate" type="date" label="Expected close" error={errors.closeDate} />
      <PillField
        name="productCodes"
        label="Products (optional, comma separated)"
        error={errors.productCodes}
      />
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onCancel} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          Convert
        </AppButton>
      </DrawerActions>
    </form>
  );
}
