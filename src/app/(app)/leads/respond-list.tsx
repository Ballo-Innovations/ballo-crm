"use client";

import { useEffect, useOptimistic, useState, useTransition } from "react";
import {
  Check,
  MessageCircle,
  MoreHorizontal,
  PanelRight,
  Phone,
  Send,
  UserPlus,
} from "lucide-react";
import { LeadStatus } from "@prisma/client";

import { CallDialog } from "@/components/calls/call-dialog";
import { customColumns } from "@/components/customfields/custom-list";
import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { SectorName } from "@/components/sectors/sectors-provider";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { useFormat } from "@/components/shared/organisation-locale";
import { GhostRows } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import { enrolAction, listSequencesAction } from "@/modules/campaigns/actions";
import type { FieldDef } from "@/modules/customfields/types";
import { compactAge } from "@/modules/pipeline/service";
import { LEAD_STATUS_LABEL, type LeadBulkAction, type LeadRow } from "@/modules/pipeline/types";

import {
  ActionMenu,
  FitBadge,
  OwnerControl,
  ReachDialog,
  ReplyChip,
  ChannelGlyph,
  StatusPill,
  channelLabel,
  firstName,
  leadEditable,
  mayTake,
  useLeadChanges,
  type MenuItem,
  type Viewer,
} from "./lead-bits";
import s from "./respond-list.module.css";

/**
 * Option A, "Respond first" (page review of 16 Dec 2026): one row per lead with its fit, status,
 * first-reply clock, how it came in, owner and age. Hover a row (or use its menu on a touch
 * screen) to call, message or mark it as contacted; tick rows to change several at once.
 */
export function RespondList({
  rows,
  now,
  viewer,
  owners,
  canEdit,
  canMessage,
  openId,
  onOpen,
  cfDefs,
  customCols,
}: {
  rows: LeadRow[];
  now: Date;
  viewer: Viewer;
  owners: { id: string; name: string }[];
  /** May change leads at all (records.edit): quick changes and the bulk bar. */
  canEdit: boolean;
  /** May message and enrol leads in sequences (engagement.log). */
  canMessage: boolean;
  openId: string | null;
  onOpen: (id: string) => void;
  cfDefs: FieldDef[];
  customCols: string[];
}) {
  const w = useWord();
  const fmt = useFormat();
  const changes = useLeadChanges();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, markBusy] = useOptimistic<readonly string[], readonly string[]>([], (cur, ids) => [
    ...cur,
    ...ids,
  ]);
  const [, startQuick] = useTransition();
  const [calling, setCalling] = useState<LeadRow | null>(null);
  const [messaging, setMessaging] = useState<LeadRow | null>(null);
  const [enrolling, setEnrolling] = useState<string[] | null>(null);

  const custom = customColumns<LeadRow>(cfDefs, customCols);
  const canTick = canEdit || canMessage;
  // Only rows still on the page count: a filter or a new page leaves the rest behind.
  const picked = rows.filter((r) => ticked.has(r.id)).map((r) => r.id);
  const all = picked.length > 0 && picked.length === rows.length;

  function quick(ids: string[], work: () => Promise<unknown>) {
    startQuick(async () => {
      markBusy(ids);
      await work();
    });
  }
  const markContacted = (r: LeadRow) =>
    quick([r.id], () => changes.move(r, { status: LeadStatus.CONTACTED }));
  const assign = (r: LeadRow, ownerId: string | null, name: string | null) =>
    quick([r.id], () => changes.assign(r, ownerId, name, viewer.id));
  function bulk(action: LeadBulkAction) {
    const ids = picked;
    quick(ids, async () => {
      if (await changes.bulk(ids, action)) setTicked(new Set());
    });
  }
  function toggle(id: string) {
    setTicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function rowClick(e: React.MouseEvent<HTMLElement>, id: string) {
    const target = e.target as HTMLElement;
    // A menu or dialog opened from the row lives in a portal; its clicks are not the row's.
    if (!e.currentTarget.contains(target)) return;
    if (target.closest("button, a, input, label, [role='checkbox'], [role='menuitem']")) return;
    onOpen(id);
  }

  function rowItems(r: LeadRow, editable: boolean): MenuItem[] {
    const items: MenuItem[] = [{ label: "Open", icon: PanelRight, onSelect: () => onOpen(r.id) }];
    if (r.phone) {
      items.push({
        label: `Call ${firstName(r.contactName)}`,
        icon: Phone,
        onSelect: () => setCalling(r),
      });
    }
    if (canMessage && (r.phone || r.email)) {
      items.push({ label: "Message", icon: MessageCircle, onSelect: () => setMessaging(r) });
    }
    if (editable && r.status === LeadStatus.NEW) {
      items.push({ label: "Mark as contacted", icon: Check, onSelect: () => markContacted(r) });
    }
    if (mayTake(viewer, r)) {
      items.push({
        label: "Assign to me",
        icon: UserPlus,
        onSelect: () => assign(r, viewer.id, null),
      });
    }
    return items;
  }

  return (
    <div
      className={s.list}
      style={
        custom.length
          ? ({
              "--custom-cols": `repeat(${custom.length}, minmax(0, 140px))`,
            } as React.CSSProperties)
          : undefined
      }
    >
      {picked.length > 0 ? (
        <div role="toolbar" aria-label="Bulk actions" className={s.bulk}>
          <KitCheckbox
            checked={all ? true : "indeterminate"}
            onChange={() => setTicked(all ? new Set() : new Set(rows.map((r) => r.id)))}
            label={
              all
                ? "Clear the selection"
                : `Select all ${w("lead", { plural: true, lower: true })} on this page`
            }
          />
          <b className="mr-1.5 ml-1 text-sm">{picked.length} selected</b>
          {canEdit && (
            <AppButton
              size="sm"
              variant="tertiary"
              icon={UserPlus}
              onClick={() => bulk("assign_me")}
            >
              Assign to me
            </AppButton>
          )}
          {canEdit && (
            <AppButton size="sm" variant="tertiary" icon={Check} onClick={() => bulk("contacted")}>
              Mark contacted
            </AppButton>
          )}
          {canMessage && (
            <AppButton
              size="sm"
              variant="tertiary"
              icon={Send}
              onClick={() => setEnrolling(picked)}
            >
              Add to a sequence
            </AppButton>
          )}
          <span className="flex-1" />
          <AppButton size="sm" variant="ghost" onClick={() => setTicked(new Set())}>
            Clear
          </AppButton>
        </div>
      ) : (
        <div className={s.head}>
          <span className={s.sel}>
            {canTick && (
              <KitCheckbox
                checked={false}
                onChange={() => setTicked(new Set(rows.map((r) => r.id)))}
                label={`Select all ${w("lead", { plural: true, lower: true })} on this page`}
              />
            )}
          </span>
          <span>{w("lead")}</span>
          <span>Fit</span>
          <span className={s.status}>Status</span>
          <span>First reply</span>
          <span className={s.via}>Came in via</span>
          <span className={s.own}>Owner</span>
          {custom.map((c) => (
            <span key={c.key} className={s.custom}>
              {c.header}
            </span>
          ))}
          <span className={s.end}>Age</span>
        </div>
      )}

      <ul aria-label={w("lead", { plural: true })} className={s.rows}>
        {rows.map((r) => {
          const editable = canEdit && leadEditable(viewer, r);
          const messageable = canMessage && (r.phone || r.email);
          return (
            <li
              key={r.id}
              className={s.row}
              aria-current={openId === r.id ? "true" : undefined}
              data-ticked={ticked.has(r.id) ? "true" : undefined}
              data-busy={busy.includes(r.id) ? "true" : undefined}
              onClick={(e) => rowClick(e, r.id)}
            >
              <span className={s.sel}>
                {canTick && (
                  <KitCheckbox
                    checked={ticked.has(r.id)}
                    onChange={() => toggle(r.id)}
                    label={`Select ${r.company}`}
                  />
                )}
              </span>
              <span className={s.lead}>
                <span aria-hidden className="contents">
                  <EntityAvatar name={r.company} size={32} className="bg-card" />
                </span>
                <span className={s.leadText}>
                  <button
                    type="button"
                    data-lead-company
                    className={s.company}
                    onClick={() => onOpen(r.id)}
                  >
                    {r.company}
                  </button>
                  <span className={s.sub}>
                    {r.contactName}
                    {r.sector && (
                      <span className={s.smSector}>
                        {" · "}
                        <SectorName sector={r.sector} />
                      </span>
                    )}
                    <span className={s.smStatus}> · {LEAD_STATUS_LABEL[r.status]}</span>
                  </span>
                </span>
              </span>
              <span className={s.meta}>
                <span className={s.cell}>
                  <FitBadge lead={r} />
                </span>
                <span className={cn(s.cell, s.status)}>
                  <StatusPill status={r.status} />
                </span>
                <span className={s.cell}>
                  <ReplyChip lead={r} now={now} />
                </span>
                <span className={cn(s.cell, s.via)}>
                  <span aria-hidden className={s.viaIcon}>
                    <ChannelGlyph channel={r.channel} className="size-3.5" />
                  </span>
                  <span className={s.viaText}>
                    <b>{channelLabel(r.channel)}</b>
                    {r.source && <small>{r.source}</small>}
                  </span>
                </span>
                <span className={cn(s.cell, s.own)}>
                  <OwnerControl
                    lead={r}
                    viewer={viewer}
                    owners={canEdit ? owners : []}
                    onAssign={(ownerId, name) => assign(r, ownerId, name)}
                  />
                </span>
                {custom.map((c) => (
                  <span key={c.key} className={cn(s.cell, s.custom)}>
                    {c.cell(r)}
                  </span>
                ))}
              </span>
              <span className={s.end}>
                <span className={s.age} title={`Came in ${fmt.dateTime(r.createdAt)}`}>
                  {compactAge(new Date(r.createdAt), now)}
                </span>
                <span className={s.acts}>
                  {r.phone && (
                    <button
                      type="button"
                      className={s.iconButton}
                      aria-label={`Call ${r.contactName}`}
                      title="Call"
                      onClick={() => setCalling(r)}
                    >
                      <Phone aria-hidden className="size-3.5" />
                    </button>
                  )}
                  {messageable && (
                    <button
                      type="button"
                      className={s.iconButton}
                      aria-label={`Message ${r.contactName}`}
                      title="Message"
                      onClick={() => setMessaging(r)}
                    >
                      <MessageCircle aria-hidden className="size-3.5" />
                    </button>
                  )}
                  {editable && r.status === LeadStatus.NEW && (
                    <button
                      type="button"
                      className={s.iconButton}
                      aria-label={`Mark ${r.company} as contacted`}
                      title="Mark as contacted"
                      onClick={() => markContacted(r)}
                    >
                      <Check aria-hidden className="size-3.5" />
                    </button>
                  )}
                </span>
                <span className={s.more}>
                  <ActionMenu
                    title={r.company}
                    items={rowItems(r, editable)}
                    trigger={
                      <button
                        type="button"
                        className={s.iconButton}
                        aria-label={`Actions for ${r.company}`}
                      >
                        <MoreHorizontal aria-hidden className="size-4" />
                      </button>
                    }
                  />
                </span>
              </span>
            </li>
          );
        })}
      </ul>

      {calling?.phone && (
        <CallDialog
          open
          onOpenChange={(open) => !open && setCalling(null)}
          person={{
            target: { type: "lead", id: calling.id },
            name: calling.contactName,
            about: calling.company,
            phone: calling.phone,
          }}
        />
      )}
      {messaging && <ReachDialog lead={messaging} onClose={() => setMessaging(null)} />}
      {enrolling && (
        <SequenceDialog
          ids={enrolling}
          onClose={() => setEnrolling(null)}
          onDone={() => {
            setEnrolling(null);
            setTicked(new Set());
          }}
        />
      )}
    </div>
  );
}

/** "Add to a sequence" from the bulk bar: pick one of the organisation's active sequences. */
function SequenceDialog({
  ids,
  onClose,
  onDone,
}: {
  ids: string[];
  onClose: () => void;
  onDone: () => void;
}) {
  const w = useWord();
  const [sequences, setSequences] = useState<{ id: string; name: string }[] | "error" | null>(null);
  const [sequenceId, setSequenceId] = useState("");
  const [busy, startBusy] = useTransition();
  useEffect(() => {
    let live = true;
    void listSequencesAction().then((r) => {
      if (!live) return;
      setSequences(
        r.ok ? r.data.filter((x) => x.active).map((x) => ({ id: x.id, name: x.name })) : "error",
      );
    });
    return () => {
      live = false;
    };
  }, []);
  const count = `${ids.length} ${ids.length === 1 ? w("lead", { lower: true }) : w("lead", { plural: true, lower: true })}`;

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Add ${count} to a sequence?`}
      description="Each one gets the sequence's messages in turn, and stops when they reply."
      actionLabel="Add to sequence"
      busyLabel="Adding"
      icon={Send}
      busy={busy}
      actionDisabled={!sequenceId}
      onConfirm={() =>
        startBusy(async () => {
          const r = await enrolAction({ sequenceId, audience: "leads", ids });
          if (!r.ok) return void notify.error(r.error.message);
          notify.success(
            `${r.data.enrolled} added to the sequence${r.data.skipped ? `, ${r.data.skipped} already on one` : ""}`,
          );
          onDone();
        })
      }
    >
      {sequences === null ? (
        <GhostRows count={2} />
      ) : sequences === "error" ? (
        <p role="alert" className="text-sm">
          The sequences did not load. Close this and try again in a moment.
        </p>
      ) : sequences.length === 0 ? (
        <p className="text-sm">
          There is no active sequence yet.{" "}
          <a href="/campaigns" className="font-semibold underline underline-offset-2">
            Set one up in Campaigns
          </a>
          .
        </p>
      ) : (
        <div role="radiogroup" aria-label="Sequence" className="mt-2 flex flex-col gap-1.5">
          {sequences.map((q) => (
            <label
              key={q.id}
              className={cn(
                "flex cursor-pointer items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-sm transition-colors",
                sequenceId === q.id
                  ? "border-ink bg-soft font-semibold"
                  : "border-line hover:border-ink",
              )}
            >
              <input
                type="radio"
                name="sequence"
                value={q.id}
                checked={sequenceId === q.id}
                onChange={() => setSequenceId(q.id)}
                className="accent-[var(--ink)]"
              />
              {q.name}
            </label>
          ))}
        </div>
      )}
    </ConfirmDialog>
  );
}
