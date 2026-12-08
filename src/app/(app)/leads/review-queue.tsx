"use client";

import { useOptimistic, useRef, useState, useTransition } from "react";
import { Check, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable, type Column } from "@/components/shared/data-table";
import { DockedDrawer, DockedSplit } from "@/components/shared/docked-drawer";
import { FilterBar, type FilterGroup } from "@/components/shared/filter-bar";
import {
  EmptyState,
  ErrorState,
  GhostRows,
  LoadingVeil,
  NoResults,
} from "@/components/shared/page-states";
import { Pagination } from "@/components/shared/pagination";
import { GradeBadge, Pill } from "@/components/shared/pills";
import { reviewSuggestedLeadsAction } from "@/modules/leadgen/actions";
import type { LeadReview } from "@/modules/leadgen/queries";
import {
  CONFIDENCE_BAND_LABEL,
  CONFIDENCE_BANDS,
  type ReviewDetail,
  type ReviewListParams,
  type ReviewListResult,
  type ReviewRow,
} from "@/modules/leadgen/types";
import { CHANNEL_LABEL } from "@/modules/pipeline/intake/types";
import { leadAge } from "@/modules/pipeline/service";
import { LEAD_CHANNELS, LEAD_KIND_LABEL } from "@/modules/pipeline/types";

import { RejectReasonPicker, useRejectReason } from "./reject-reason";
import { ReviewDrawer } from "./review-drawer";

const KINDS = Object.keys(LEAD_KIND_LABEL) as (keyof typeof LEAD_KIND_LABEL)[];

/** The queue's filters: source, kind, how it came in and confidence. They combine. */
const groups = (sources: ReviewListResult["sources"]): FilterGroup[] => [
  {
    key: "source",
    label: "Source",
    options: sources.map((s) => ({ value: s.key, label: s.label })),
  },
  {
    key: "kind",
    label: "Kind",
    options: KINDS.map((k) => ({ value: k, label: LEAD_KIND_LABEL[k] })),
  },
  {
    key: "channel",
    label: "Came in via",
    options: LEAD_CHANNELS.map((c) => ({ value: c, label: CHANNEL_LABEL[c] })),
  },
  {
    key: "confidence",
    label: "Confidence",
    options: CONFIDENCE_BANDS.map((b) => ({ value: b, label: CONFIDENCE_BAND_LABEL[b] })),
  },
];

function toQuery(p: ReviewListParams, open: string | null): string {
  const q = new URLSearchParams({ view: p.view });
  if (p.q) q.set("q", p.q);
  if (p.source.length) q.set("source", p.source.join(","));
  if (p.kind.length) q.set("kind", p.kind.join(","));
  if (p.channel.length) q.set("channel", p.channel.join(","));
  if (p.confidence.length) q.set("confidence", p.confidence.join(","));
  if (p.page !== 1) q.set("page", String(p.page));
  if (open) q.set("open", open);
  return q.toString();
}

function columns(view: ReviewListParams["view"]): Column<ReviewRow>[] {
  return [
    {
      key: "company",
      header: "Company",
      cell: (r) => (
        <span className="min-w-0 leading-tight">
          <span data-review-company className="block truncate">
            {r.company}
          </span>
          <span className="text-mute block truncate text-xs font-normal">{r.contactName}</span>
        </span>
      ),
    },
    { key: "source", header: "Source", cell: (r) => r.sourceLabel ?? "-" },
    { key: "kind", header: "Kind", cell: (r) => <Pill>{LEAD_KIND_LABEL[r.kind]}</Pill> },
    {
      key: "confidence",
      header: "Confidence",
      numeric: true,
      cell: (r) => (r.confidence === null ? "-" : r.confidence),
    },
    {
      key: "fit",
      header: "Fit",
      cell: (r) => (r.grade ? <GradeBadge grade={r.grade} score={r.fitScore ?? undefined} /> : "-"),
    },
    view === "rejected"
      ? {
          key: "reason",
          header: "Reason",
          cell: (r) => <span className="line-clamp-2 text-sm">{r.rejectedReason ?? "-"}</span>,
        }
      : {
          key: "quote",
          header: "Evidence",
          lowPriority: true,
          cell: (r) =>
            r.quote ? (
              <q className="text-mute line-clamp-2 max-w-[340px] text-xs">{r.quote}</q>
            ) : (
              <span className="text-mute">-</span>
            ),
        },
    {
      key: "channel",
      header: "Came in via",
      lowPriority: true,
      cell: (r) => <Pill>{CHANNEL_LABEL[r.channel]}</Pill>,
    },
    {
      key: "age",
      header: "Age",
      numeric: true,
      lowPriority: true,
      cell: (r) => leadAge(new Date(r.createdAt)),
    },
  ];
}

/**
 * The review queue on /leads (E13-08): suggested leads from the lead engine wait here for a
 * person to accept, reject or merge them, with the evidence that made them a lead. The rejected
 * view lists the ones turned down and why. All state lives in the URL.
 */
export function ReviewQueue({
  params,
  result,
  openId,
  lead,
  review,
  canRestore = false,
}: {
  params: ReviewListParams;
  result: ReviewListResult | "error";
  openId: string | null;
  lead: ReviewDetail | null | "error";
  review: LeadReview | null;
  /** Managers and admins may bring a rejected lead back (E13-28). */
  canRestore?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [drawerPending, startDrawer] = useTransition();
  const [view, setView] = useOptimistic(params);
  const [openView, setOpenView] = useOptimistic(openId);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkReject, setBulkReject] = useState(false);
  const reason = useRejectReason();
  const [busy, startBusy] = useTransition();

  const latest = useRef({ view: params, open: openId });
  const seen = useRef({ params, openId });
  if (seen.current.params !== params || seen.current.openId !== openId) {
    seen.current = { params, openId };
    latest.current = { view: params, open: openId };
  }
  function go(next: Partial<ReviewListParams>, keepPage = false) {
    const base = latest.current.view;
    const merged = { ...base, ...next, page: keepPage ? (next.page ?? base.page) : 1 };
    latest.current = { ...latest.current, view: merged };
    const url = `${pathname}?${toQuery(merged, latest.current.open)}`;
    setSelected(new Set());
    startTransition(() => {
      setView(merged);
      router.replace(url, { scroll: false });
    });
  }
  function setOpen(id: string | null) {
    if (id !== null && id === latest.current.open) return;
    latest.current = { ...latest.current, open: id };
    const url = `${pathname}?${toQuery(latest.current.view, id)}`;
    startDrawer(() => {
      setOpenView(id);
      router.replace(url, { scroll: false });
    });
  }
  const clearAll = () => go({ q: "", source: [], kind: [], channel: [], confidence: [] });

  function bulk(action: "accept" | "reject") {
    const ids = [...selected];
    startBusy(async () => {
      const res = await reviewSuggestedLeadsAction(
        action === "accept" ? { action, ids } : { action, ids, reason: reason.value },
      );
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      const { done, failed } = res.data;
      const verb = action === "accept" ? "accepted" : "rejected";
      if (done.length)
        notify.success(`${done.length} ${done.length === 1 ? "lead" : "leads"} ${verb}`);
      if (failed.length) {
        notify.error(
          `${failed.length} could not be ${verb}: ${failed[0]!.message}${failed.length > 1 ? " (and others)" : ""}`,
        );
      }
      setSelected(new Set(failed.map((f) => f.id)));
      setBulkReject(false);
      reason.reset();
      router.refresh();
    });
  }

  const loadingDrawer = drawerPending && openView !== openId;
  const current = lead && lead !== "error" && !loadingDrawer ? lead : null;
  const suggestedView = params.view === "suggested";

  return (
    <DockedSplit>
      <section className="bg-card rounded-card min-w-0 flex-1 p-4 md:p-[26px]">
        {result === "error" ? (
          <ErrorState title="The review queue didn't load" onRetry={() => router.refresh()} />
        ) : result.grandTotal === 0 ? (
          <EmptyState
            title={suggestedView ? "No suggestions waiting" : "Nothing rejected"}
            text={
              suggestedView
                ? "When a lead source finds a lead it is not sure about, it waits here with its evidence for you to accept, reject or merge."
                : "Suggestions you turn down are listed here with the reason, until they are deleted after the retention period."
            }
            actions={null}
          />
        ) : (
          <div className="flex flex-col gap-4">
            <FilterBar
              searchLabel="Search suggestions"
              searchPlaceholder="Search company, contact or email"
              search={view.q}
              onSearchChange={(q) => go({ q })}
              groups={groups(result.sources)}
              selected={{
                source: view.source,
                kind: view.kind,
                channel: view.channel,
                confidence: view.confidence,
              }}
              onSelectedChange={(key, values) => go({ [key]: values })}
              shown={result.total}
              total={result.grandTotal}
              onClearAll={clearAll}
            />

            {suggestedView && selected.size > 0 && (
              <div
                role="region"
                aria-label="Bulk review"
                className="bg-soft flex flex-wrap items-center gap-2 rounded-2xl px-4 py-2.5"
              >
                <span className="mr-auto text-sm font-semibold">{selected.size} selected</span>
                <AppButton size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                  Clear
                </AppButton>
                <AppButton
                  size="sm"
                  variant="secondary"
                  icon={X}
                  onClick={() => setBulkReject(true)}
                  disabled={busy}
                >
                  Reject {selected.size}
                </AppButton>
                <AppButton
                  size="sm"
                  icon={Check}
                  loading={busy && !bulkReject}
                  onClick={() => bulk("accept")}
                >
                  Accept {selected.size}
                </AppButton>
              </div>
            )}

            <LoadingVeil loading={pending} label="Loading suggestions">
              {result.total === 0 ? (
                <NoResults
                  title="No suggestions match"
                  text={
                    params.q
                      ? `Nothing matches "${params.q}" with these filters.`
                      : "No lead in this list matches these filters."
                  }
                  onClear={clearAll}
                />
              ) : (
                <DataTable
                  label={suggestedView ? "Suggested leads" : "Rejected leads"}
                  rows={result.rows}
                  columns={columns(params.view)}
                  getRowId={(r) => r.id}
                  openId={openView}
                  onRowClick={(r) => setOpen(r.id)}
                  compact={!!openView}
                  {...(suggestedView ? { selected, onSelectedChange: setSelected } : {})}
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

      <ConfirmDialog
        open={bulkReject}
        onOpenChange={(o) => {
          setBulkReject(o);
          if (!o) reason.reset();
        }}
        title={`Reject ${selected.size} ${selected.size === 1 ? "suggestion" : "suggestions"}?`}
        description="They leave the queue with this reason, which is kept for the lead source reports."
        actionLabel="Reject"
        busyLabel="Rejecting…"
        icon={X}
        busy={busy}
        actionDisabled={!reason.value}
        onConfirm={() => bulk("reject")}
      >
        <RejectReasonPicker state={reason} />
      </ConfirmDialog>

      <DockedDrawer
        open={!!openView}
        onClose={() => setOpen(null)}
        title={current?.company ?? "Suggested lead"}
        subtitle={
          current
            ? `${current.contactName} · ${current.status === "REJECTED" ? "Rejected" : "Suggested"}`
            : undefined
        }
      >
        {loadingDrawer ? (
          <GhostRows count={4} />
        ) : lead === "error" ? (
          <ErrorState title="This lead didn't load" onRetry={() => router.refresh()} />
        ) : !current ? (
          <EmptyState
            title="Lead not available"
            text="It may have been reviewed already, or it is not yours to review."
            actions={null}
          />
        ) : (
          <ReviewDrawer
            key={current.id}
            lead={current}
            review={review}
            canRestore={canRestore}
            onDone={() => {
              setSelected((s) => {
                const next = new Set(s);
                next.delete(current.id);
                return next;
              });
              setOpen(null);
            }}
          />
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}
