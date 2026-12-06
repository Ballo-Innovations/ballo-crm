"use client";

import { useVocabulary, useWord } from "@/components/industry/industry-provider";
import type { LabelGroups } from "@/modules/industry/types";
import { useEffect, useOptimistic, useRef, useState, useTransition } from "react";
import { Mail, MessageSquareText, Mic } from "lucide-react";

import { FilledNote, setFieldValue, useFill } from "@/components/assist/form-assist";
import {
  FORM_VIEW,
  InputViews,
  SayView,
  TalkView,
  useSpeechSupported,
  useAssistFill,
} from "@/components/assist/input-views";
import { EngagementDrafts } from "@/components/assist/engagement-drafts";
import { Plus } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer, DockedSplit, DrawerActions } from "@/components/shared/docked-drawer";
import { FilterBar, type FilterGroup } from "@/components/shared/filter-bar";
import { EmptyState, LoadingVeil, NoResults } from "@/components/shared/page-states";
import { Pagination } from "@/components/shared/pagination";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { logEngagementAction } from "@/modules/engagement/actions";
import { engagementListToQuery } from "@/modules/engagement/service";
import {
  ENGAGEMENT_TYPES,
  LOGGABLE_TYPES,
  type AccountChoice,
  type EngagementListParams,
  type EngagementListResult,
  type EngagementRow,
  type LoggableType,
} from "@/modules/engagement/types";

const GROUPS = (ENGAGEMENT_TYPE_LABEL: LabelGroups["engagementType"]): FilterGroup[] => [
  {
    key: "types",
    label: "Type",
    options: ENGAGEMENT_TYPES.map((v) => ({ value: v, label: ENGAGEMENT_TYPE_LABEL[v] })),
  },
];

const COLUMNS = (ENGAGEMENT_TYPE_LABEL: LabelGroups["engagementType"]): Column<EngagementRow>[] => [
  {
    key: "title",
    header: "Event",
    cell: (r) => (
      <span className="min-w-0 leading-tight">
        <span data-event-title className="block truncate">
          {r.title}
        </span>
        <span className="text-mute block text-xs font-normal">{r.accountName}</span>
      </span>
    ),
  },
  {
    key: "type",
    header: "Type",
    cell: (r) => <Pill strong={r.type === "DC_TOUR"}>{ENGAGEMENT_TYPE_LABEL[r.type]}</Pill>,
  },
  { key: "contact", header: "Contact", lowPriority: true, cell: (r) => r.contact ?? "-" },
  { key: "by", header: "Logged by", lowPriority: true, cell: (r) => r.createdBy ?? "-" },
  {
    key: "points",
    header: "Points",
    numeric: true,
    cell: (r) => (r.points ? `+${r.points}` : "0"),
  },
  {
    key: "date",
    header: "Date",
    numeric: true,
    cell: (r) => <When at={r.occurredAt} />,
  },
];

/** The event log and its drawer (E3-01). All list state lives in the URL. */
export function EngagementLog({
  params,
  result,
  openId,
  canLog,
  accounts,
}: {
  params: EngagementListParams;
  result: EngagementListResult;
  openId: string | null;
  canLog: boolean;
  accounts: AccountChoice[];
}) {
  const w = useWord();
  const ENGAGEMENT_TYPE_LABEL = useVocabulary().labels.engagementType;
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [view, setView] = useOptimistic(params);
  const [openView, setOpenView] = useOptimistic(openId);

  function href(list: EngagementListParams, open: string | null) {
    const query = engagementListToQuery(list);
    if (open) query.open = open;
    const qs = new URLSearchParams(query).toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }
  // The latest list and drawer the user asked for, so one navigation never undoes the other.
  const latest = useRef({ view: params, open: openId });
  const seen = useRef({ params, openId });
  if (seen.current.params !== params || seen.current.openId !== openId) {
    seen.current = { params, openId };
    latest.current = { view: params, open: openId };
  }
  function go(next: Partial<EngagementListParams>, keepPage = false) {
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
    latest.current = { ...latest.current, open: id };
    const url = href(latest.current.view, id);
    startTransition(() => {
      setOpenView(id);
      router.replace(url, { scroll: false });
    });
  }
  const clearAll = () => go({ q: "", types: [] });
  const isNew = openView === "new";
  const current = !isNew ? (result.rows.find((r) => r.id === openView) ?? null) : null;
  const logButton = canLog && (
    <AppButton variant="hero" icon={Plus} onClick={() => setOpen("new")}>
      Log engagement
    </AppButton>
  );

  return (
    <DockedSplit>
      <section className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]">
        {result.grandTotal === 0 ? (
          <EmptyState
            title={`No ${w("engagement", { plural: true, lower: true })} logged yet`}
            text={`Log a ${ENGAGEMENT_TYPE_LABEL.DC_TOUR.toLowerCase()}, ${ENGAGEMENT_TYPE_LABEL.DEMO.toLowerCase()}, ${ENGAGEMENT_TYPE_LABEL.EVENT.toLowerCase()} or ${ENGAGEMENT_TYPE_LABEL.MEETING.toLowerCase()}. Each one lifts the engagement score.`}
            actions={logButton}
          />
        ) : (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-start gap-2">
              {/* basis 320px: on a phone the filters take the row and the button wraps below */}
              <div className="min-w-0 flex-[1_1_320px]">
                <FilterBar
                  searchLabel="Search engagement"
                  searchPlaceholder="Search event, account or contact"
                  search={view.q}
                  onSearchChange={(q) => go({ q })}
                  groups={GROUPS(ENGAGEMENT_TYPE_LABEL)}
                  selected={{ types: view.types }}
                  onSelectedChange={(_key, values) =>
                    go({ types: values as EngagementListParams["types"] })
                  }
                  shown={result.total}
                  total={result.grandTotal}
                  // The chart above counts the last 12 months; the log is every event.
                  countLabel="events, all time"
                  onClearAll={clearAll}
                />
              </div>
              {logButton}
            </div>

            <LoadingVeil loading={pending} label="Loading engagement">
              {result.total === 0 ? (
                <NoResults
                  title="No events match"
                  text={
                    params.q
                      ? `Nothing matches "${params.q}" with these filters. Try an account or contact name.`
                      : "No event matches these filters."
                  }
                  onClear={clearAll}
                />
              ) : (
                <DataTable
                  label="Engagement events"
                  rows={result.rows}
                  columns={COLUMNS(ENGAGEMENT_TYPE_LABEL)}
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
        title={isNew ? "Log engagement" : (current?.title ?? "Event")}
        subtitle={
          current ? `${ENGAGEMENT_TYPE_LABEL[current.type]} - ${current.accountName}` : undefined
        }
      >
        {isNew ? (
          canLog ? (
            <LogForm accounts={accounts} onDone={() => setOpen(null)} />
          ) : (
            <EmptyState
              title="You can't log engagement"
              text="Ask a manager if you need to log tours, demos or meetings."
              actions={null}
            />
          )
        ) : current ? (
          <EventDetails event={current} />
        ) : (
          <EmptyState
            title="Event not available"
            text="It may be on another page of the log, or on an account you can't see."
            actions={null}
          />
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

/** When an event happened, in the organisation's time zone, with the time in a tooltip. */
function When({ at }: { at: Date | string }) {
  const fmt = useFormat();
  return <span title={fmt.dateTime(at)}>{fmt.date(at)}</span>;
}

function EventDetails({ event }: { event: EngagementRow }) {
  const fmt = useFormat();
  const rows: [string, string | null][] = [
    ["Account", event.accountName],
    ["When", fmt.dateTime(event.occurredAt)],
    ["Contact", event.contact],
    ["Deal", event.opportunity],
    ["Product", event.productCode],
    ["Engagement points", event.points ? `+${event.points}` : "0"],
    ["Logged by", event.createdBy],
    ["Notes", event.body],
  ];
  return (
    <div className="flex flex-col gap-4">
      <dl className="grid gap-3 text-sm">
        {rows
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt className="text-mute text-xs">{k}</dt>
              <dd className="whitespace-pre-line">{v}</dd>
            </div>
          ))}
      </dl>
      <Link
        href={`/accounts?open=${event.accountId}&section=timeline`}
        className="text-sm font-semibold underline underline-offset-2"
      >
        Open the account timeline
      </Link>
    </div>
  );
}

const FIX_TOAST = "engagement-form-errors";
const SELECT_CLASS =
  "bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";

function LogForm({ accounts, onDone }: { accounts: AccountChoice[]; onDone: () => void }) {
  const w = useWord();
  const ENGAGEMENT_TYPE_LABEL = useVocabulary().labels.engagementType;
  const fmt = useFormat();
  const today = fmt.isoDate(new Date());
  const form = useRef<HTMLFormElement>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [type, setType] = useState<LoggableType>("DC_TOUR");
  const [accountId, setAccountId] = useState("");
  const [saving, startSaving] = useTransition();
  const account = accounts.find((a) => a.id === accountId);
  const [view, setView] = useState<string>("talk");
  const speech = useSpeechSupported();
  const filler = useFill(form, ["title", "date", "productCode", "body"]);
  // The contact and deal pickers remount when the account changes: set them once they have.
  const pendingPicks = useRef<Record<string, string> | null>(null);

  function applyValues(values: Record<string, string>, source: "brutus" | "rules") {
    if ((LOGGABLE_TYPES as readonly string[]).includes(values.type ?? ""))
      setType(values.type as LoggableType);
    if (values.accountId && accounts.some((a) => a.id === values.accountId)) {
      pendingPicks.current = {
        contactId: values.contactId ?? "",
        opportunityId: values.opportunityId ?? "",
      };
      setAccountId(values.accountId);
    }
    filler.apply(values, source);
    setView(FORM_VIEW);
  }
  const ai = useAssistFill("engagement", applyValues);

  useEffect(() => {
    const picks = pendingPicks.current;
    if (!picks) return;
    pendingPicks.current = null;
    for (const [name, value] of Object.entries(picks)) {
      const el = form.current?.elements.namedItem(name);
      if (value && el instanceof HTMLSelectElement) setFieldValue(el, value);
    }
  }, [accountId]);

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
      type,
    };
    startSaving(async () => {
      const res = await logEngagementAction(input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(`Engagement logged. Account score is now ${res.data.engagementScore}.`);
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

  const label = (name: string, text: string) => (
    <span className={cn("text-[13px] font-semibold", errors[name] && "text-danger")}>{text}</span>
  );
  const fieldError = (name: string) =>
    errors[name] && <span className="text-danger pl-1 text-xs">{errors[name]}</span>;

  return (
    <form
      ref={form}
      onSubmit={submit}
      onChange={(e) =>
        fixing(e.target instanceof HTMLElement ? (e.target.getAttribute("name") ?? "") : "")
      }
      noValidate
      aria-label="Log engagement"
      className="flex flex-col gap-1"
    >
      <InputViews
        view={view}
        onViewChange={setView}
        views={[
          {
            key: "talk",
            label: "Talk",
            icon: Mic,
            available: speech,
            content: (
              <TalkView
                hint="Say what happened, with whom, at which account and when"
                pending={ai.pending}
                onText={(t) => ai.fill(t)}
              />
            ),
          },
          {
            key: "type",
            label: "Type it",
            icon: MessageSquareText,
            available: !speech,
            content: (
              <SayView
                placeholder="For example: met Mutale at Kafue Agro yesterday, they want a quote"
                pending={ai.pending}
                onText={(t) => ai.fill(t)}
              />
            ),
          },
          {
            key: "drafts",
            label: "From messages and calendar",
            icon: Mail,
            content: <EngagementDrafts onPick={(values) => applyValues(values, "rules")} />,
          },
        ]}
        form={
          <div className="flex flex-col gap-1">
            <FilledNote
              filled={filler.filled}
              labels={{ title: "Title", date: "Date", productCode: "Product", body: "Notes" }}
              onUndo={filler.undo}
            />
            <div role="radiogroup" aria-label="Type" className="flex flex-col gap-1.5">
              {label("type", "What happened")}
              <div className="flex flex-wrap gap-1.5">
                {LOGGABLE_TYPES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    role="radio"
                    aria-checked={type === t}
                    onClick={() => {
                      setType(t);
                      fixing("type");
                    }}
                    className={cn(
                      "h-9 rounded-full px-3.5 text-sm font-semibold transition-colors",
                      type === t ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                    )}
                  >
                    {ENGAGEMENT_TYPE_LABEL[t]}
                  </button>
                ))}
              </div>
              {fieldError("type")}
            </div>

            <label className="flex flex-col gap-1.5 pt-3">
              {label("accountId", "Account")}
              <select
                name="accountId"
                aria-label="Account"
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className={cn(SELECT_CLASS, errors.accountId && "border-danger")}
              >
                <option value="">Pick the account</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              {fieldError("accountId")}
            </label>

            <label className="flex flex-col gap-1.5 pt-3">
              {label("contactId", "Contact (optional)")}
              <select
                key={`c-${accountId}`}
                name="contactId"
                aria-label="Contact (optional)"
                defaultValue=""
                disabled={!account?.contacts.length}
                className={cn(SELECT_CLASS, errors.contactId && "border-danger")}
              >
                <option value="">{account ? "No contact" : "Pick the account first"}</option>
                {account?.contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              {fieldError("contactId")}
            </label>

            <label className="flex flex-col gap-1.5 pt-3">
              {label("opportunityId", "Deal (optional)")}
              <select
                key={`o-${accountId}`}
                name="opportunityId"
                aria-label="Deal (optional)"
                defaultValue=""
                disabled={!account?.opportunities.length}
                className={cn(SELECT_CLASS, errors.opportunityId && "border-danger")}
              >
                <option value="">{account ? "No deal" : "Pick the account first"}</option>
                {account?.opportunities.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
              {fieldError("opportunityId")}
            </label>

            <PillField name="title" label="Title" error={errors.title} />
            <PillField
              name="date"
              type="date"
              label="Date"
              defaultValue={today}
              max={today}
              error={errors.date}
            />
            <PillField
              name="productCode"
              label={`${w("product")} (optional)`}
              error={errors.productCode}
            />

            <label className="flex flex-col gap-1.5 pt-3">
              {label("body", "Notes (optional)")}
              <textarea
                name="body"
                rows={3}
                className="bg-soft focus:border-ink focus:bg-card rounded-[22px] border-[1.5px] border-transparent px-[18px] py-3 text-[15px] outline-none"
              />
              {fieldError("body")}
            </label>
          </div>
        }
      />

      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" variant="primary" loading={saving}>
          {saving ? "Saving…" : `Save ${w("engagement", { lower: true })}`}
        </AppButton>
      </DrawerActions>
    </form>
  );
}
