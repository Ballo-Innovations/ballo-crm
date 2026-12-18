"use client";

import { useCallback, useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Bell, Columns3, Download, FileSignature, List, Mail, MoreHorizontal } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import {
  KitMenu,
  KitMenuContent,
  KitMenuItem,
  KitMenuSeparator,
  KitMenuTrigger,
} from "@/components/shared/kit-menu";
import { EmptyState, ErrorState, LoadingVeil } from "@/components/shared/page-states";
import { useFormat } from "@/components/shared/organisation-locale";
import { useViewParam, ViewSwitch, type ViewOption } from "@/components/shared/view-switch";
import { SectionHeader } from "@/components/shell/section-header";
import { filterRenewals } from "@/modules/contracts/service";
import type { RenewalBucket, RenewalItem, RenewalProgress } from "@/modules/contracts/types";
import { renewalsCsv } from "@/modules/csv/service";

import { RenewalModal } from "./renewal-modal";
import {
  ownersOf,
  useRenewalActions,
  withDraft,
  type LocalDrafts,
} from "./renewal-parts";
import { RenewalsBoard, type Horizon } from "./renewals-board";
import { RenewalsList } from "./renewals-list";

type Layout = "list" | "board";
const LAYOUT_KEYS: readonly Layout[] = ["list", "board"];
const LAYOUTS: readonly ViewOption<Layout>[] = [
  { key: "list", label: "List", icon: List },
  { key: "board", label: "Board", icon: Columns3 },
];

/**
 * The renewals page (page review, 16 Dec 2026): List (option A, "Due by when", the default)
 * or Board (option C, `?layout=board`), the same contracts and the same modal. Filters live on
 * the page; the open renewal is in the address (`?open=<id>`) without asking the server again.
 */
export function RenewalsView({
  items,
  initialBucket,
  meId,
  canAct,
  canDeal,
  canCampaign,
  canTemplates,
}: {
  /** null when the list could not be loaded. */
  items: RenewalItem[] | null;
  initialBucket: RenewalBucket | null;
  meId: string;
  /** Start, send and remind (contracts.send). */
  canAct: boolean;
  /** Start renewal with a deal (records.edit). */
  canDeal: boolean;
  /** Email these accounts (engagement.log). */
  canCampaign: boolean;
  /** The reminder email's wording (admin.manage). */
  canTemplates: boolean;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const fmt = useFormat();
  const w = useWord();
  const [layout, setLayout] = useViewParam(LAYOUT_KEYS);
  const [switching, startSwitch] = useTransition();
  const [retrying, startRetry] = useTransition();

  const [q, setQ] = useState("");
  const [owner, setOwner] = useState("all");
  const [bucket, setBucket] = useState<RenewalBucket | null>(initialBucket);
  const [progress, setProgress] = useState<RenewalProgress | null>(null);
  const [within, setWithin] = useState<Horizon>(90);

  // Drafts started or undone here show at once; fresh data from the server replaces them.
  const [local, setLocal] = useState<LocalDrafts>({});
  useEffect(() => setLocal((m) => (Object.keys(m).length ? {} : m)), [items]);
  const actions = useRenewalActions(setLocal);

  const all = useMemo(
    () =>
      (items ?? []).map((r) => (r.id in local ? withDraft(r, local[r.id] ?? null) : r)),
    [items, local],
  );
  const owners = useMemo(() => ownersOf(all), [all]);
  const ownerId = owner === "all" ? null : owner === "me" ? meId : owner;

  const tileBase = filterRenewals(all, { q, ownerId });
  const progressBase = filterRenewals(tileBase, { bucket });
  const listRows = filterRenewals(progressBase, { progress });
  const boardRows = filterRenewals(tileBase, { within });
  const shown = layout === "board" ? boardRows : listRows;

  // The open renewal, in the address so it can be shared and survives a reload.
  const openId = params.get("open");
  const opened = openId ? (all.find((r) => r.id === openId) ?? null) : null;
  const [last, setLast] = useState<RenewalItem | null>(null);
  useEffect(() => {
    if (opened) setLast(opened);
  }, [opened]);
  const setOpen = useCallback((id: string | null) => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("open", id);
    else url.searchParams.delete("open");
    window.history.replaceState(null, "", url);
  }, []);
  const close = useCallback(() => setOpen(null), [setOpen]);

  /** A tile; the insight link's `?mark=` has done its job once one is picked. */
  function chooseBucket(b: RenewalBucket | null) {
    setBucket(b);
    const url = new URL(window.location.href);
    if (!url.searchParams.has("mark")) return;
    url.searchParams.delete("mark");
    window.history.replaceState(null, "", url);
  }

  function reset() {
    setQ("");
    setOwner("all");
    chooseBucket(null);
    setProgress(null);
    setWithin(90);
  }

  function exportCsv() {
    const text = renewalsCsv(shown, fmt.currency);
    const url = URL.createObjectURL(new Blob(["﻿", text], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `renewals-${fmt.isoDate(new Date())}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify.success(`${shown.length} ${shown.length === 1 ? "renewal" : "renewals"} exported`);
  }

  const switchTo = (next: Layout) => startSwitch(() => setLayout(next));

  const header = (
    <SectionHeader
      actions={
        <div className="flex items-center gap-2">
          <ViewSwitch
            options={LAYOUTS}
            value={layout}
            onChange={switchTo}
            label="Renewals view"
            className="max-md:hidden"
          />
          <ViewSwitch
            options={LAYOUTS}
            value={layout}
            onChange={switchTo}
            label="Renewals view"
            compact
            className="md:hidden"
          />
          <KitMenu>
            <KitMenuTrigger asChild>
              <button
                type="button"
                aria-label="More renewal tools"
                title="More"
                className="bg-card hover:bg-line grid size-11 shrink-0 place-items-center rounded-full transition-colors"
              >
                <MoreHorizontal aria-hidden className="size-5" />
              </button>
            </KitMenuTrigger>
            <KitMenuContent>
              <KitMenuItem icon={Download} onSelect={exportCsv} disabled={!items?.length}>
                Export CSV
              </KitMenuItem>
              {canCampaign && (
                <KitMenuItem
                  icon={Mail}
                  href="/messages?campaign=renewals"
                  hint={`The renewal campaign, for ${w("contract", { lower: true, plural: true })} ending soon`}
                >
                  Email these {w("account", { lower: true, plural: true })}
                </KitMenuItem>
              )}
              {canTemplates && (
                <>
                  <KitMenuSeparator />
                  <KitMenuItem
                    icon={Bell}
                    href="/contracts/templates#contract-emails"
                    hint="90, 60 and 30 days before the end"
                  >
                    Reminder emails
                  </KitMenuItem>
                </>
              )}
            </KitMenuContent>
          </KitMenu>
        </div>
      }
    />
  );

  if (items === null) {
    return (
      <>
        {header}
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <LoadingVeil loading={retrying} label="Loading renewals">
            <ErrorState
              title="We could not load your renewals"
              text="This is usually a dropped connection. Nothing you saved is lost."
              onRetry={() => startRetry(() => router.refresh())}
            />
          </LoadingVeil>
        </section>
      </>
    );
  }

  if (all.length === 0) {
    const contracts = w("contract", { lower: true, plural: true });
    return (
      <>
        {header}
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <EmptyState
            title={`No ${contracts} end in the next 90 days`}
            text={`Signed and active ${contracts} show here 90 days before they end, and the ${w("account", { lower: true })} owner is emailed at 90, 60 and 30 days. One that ends without a signed renewal stays here until it is renewed.`}
            actions={
              <Link
                href="/contracts"
                className="bg-ink text-shell inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold hover:opacity-90"
              >
                <FileSignature aria-hidden className="size-4" />
                View all {contracts}
              </Link>
            }
          />
        </section>
      </>
    );
  }

  return (
    <>
      {header}
      <LoadingVeil loading={switching} label="Loading renewals">
        {layout === "board" ? (
          <RenewalsBoard
            rows={boardRows}
            q={q}
            onSearch={setQ}
            owners={owners}
            meId={meId}
            owner={owner}
            onOwner={setOwner}
            within={within}
            onWithin={setWithin}
            onReset={reset}
            onOpen={setOpen}
            actions={actions}
            canAct={canAct}
          />
        ) : (
          <RenewalsList
            rows={listRows}
            tileBase={tileBase}
            progressBase={progressBase}
            total={all.length}
            q={q}
            onSearch={setQ}
            owners={owners}
            meId={meId}
            owner={owner}
            onOwner={setOwner}
            bucket={bucket}
            onBucket={chooseBucket}
            progress={progress}
            onProgress={setProgress}
            onReset={reset}
            onOpen={setOpen}
            actions={actions}
            canAct={canAct}
            canDeal={canDeal}
          />
        )}
      </LoadingVeil>
      <RenewalModal
        item={opened ?? last}
        open={!!opened}
        onClose={close}
        actions={actions}
        canAct={canAct}
        canDeal={canDeal}
      />
    </>
  );
}
