"use client";

import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import type { IdentityKind } from "@prisma/client";
import { Check, ExternalLink, GitMerge, Link2, RotateCcw, Unlink, X } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { GradeBadge, Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { formatPhone } from "@/modules/accounts/phone";
import {
  acceptSuggestedLeadAction,
  linkLeadIdentityAction,
  mergeSuggestedLeadAction,
  rejectSuggestedLeadAction,
  restoreRejectedLeadAction,
  searchMergeTargetsAction,
  unlinkLeadIdentityAction,
} from "@/modules/leadgen/actions";
import type { LeadReview } from "@/modules/leadgen/queries";
import type { MergeTarget, ReviewDetail } from "@/modules/leadgen/types";
import { CHANNEL_LABEL } from "@/modules/pipeline/intake/types";
import { LEAD_KIND_LABEL, LEAD_STATUS_LABEL } from "@/modules/pipeline/types";

import { RejectReasonPicker, useRejectReason } from "./reject-reason";
import { TriageFact } from "./triage-fact";

const IDENTITY_LABEL: Record<IdentityKind, string> = {
  EMAIL: "Email",
  PHONE: "Phone",
  WHATSAPP: "WhatsApp",
  MESSENGER: "Messenger",
  INSTAGRAM: "Instagram",
  X: "X",
  LINKEDIN: "LinkedIn",
  TIKTOK: "TikTok",
};
const IDENTITY_KINDS = Object.keys(IDENTITY_LABEL) as IdentityKind[];

const MERGE_REASON: Record<string, string> = {
  SAME_NAME_AND_COMPANY: "Same name and company",
  ID_IN_MESSAGE: "Their message names this lead's email or phone",
};

/** "3 Dec 2026", or with the time, in the organisation's time zone (E12-16). */
function When({ at, time = false }: { at: Date | string; time?: boolean }) {
  const fmt = useFormat();
  return <>{time ? fmt.dateTime(at) : fmt.date(at)}</>;
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** "employeeCount" -> "Employee count". */
function fieldLabel(field: string): string {
  const words = field
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words ? words[0]!.toUpperCase() + words.slice(1) : field;
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: React.ReactNode;
}) {
  const id = `review-${title.toLowerCase().replace(/\W+/g, "-")}`;
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2.5">
      <h3 id={id} className="text-sm font-semibold">
        {title}
        {count !== undefined && <span className="text-mute font-normal"> ({count})</span>}
      </h3>
      {children}
    </section>
  );
}

/**
 * The drawer of a queued lead (E13-08): what the source found, the evidence and conversation
 * behind it, enriched fields with where each came from, look-alike leads and the person's
 * channel ids; and the review: accept, reject with a reason, or merge into an open lead.
 */
export function ReviewDrawer({
  lead,
  review,
  canRestore = false,
  onDone,
}: {
  lead: ReviewDetail;
  review: LeadReview | null;
  /** Managers and admins may bring a rejected lead back (E13-28). */
  canRestore?: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [rejecting, setRejecting] = useState(false);
  const [mergeInto, setMergeInto] = useState<MergeTarget | null>(null);
  const [merging, setMerging] = useState(false);
  const reason = useRejectReason();
  const waiting = lead.status === "SUGGESTED";

  function act(
    work: () => Promise<{ ok: true } | { ok: false; error: { message: string } }>,
    done: string,
  ) {
    start(async () => {
      const res = await work();
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(done);
      setRejecting(false);
      setMergeInto(null);
      reason.reset();
      onDone();
      router.refresh();
    });
  }

  const facts: [string, React.ReactNode][] = [
    ["Contact", lead.contactName],
    ["Email", lead.email],
    ["Phone", lead.phone && formatPhone(lead.phone)],
    ["Source", lead.sourceLabel],
    ["Came in via", CHANNEL_LABEL[lead.channel]],
    ["Triage", lead.triage && <TriageFact triage={lead.triage} />],
    ["Kind", LEAD_KIND_LABEL[lead.kind]],
    ["Confidence", lead.confidence === null ? null : `${lead.confidence} of 100`],
    ["Fit", lead.grade && <GradeBadge grade={lead.grade} score={lead.fitScore ?? undefined} />],
    ["Campaign", lead.campaign],
    ["Owner", lead.owner ?? "Unassigned"],
    ["Reason", lead.rejectedReason],
    ["Reviewed", lead.reviewedAt && <When at={lead.reviewedAt} time />],
    ["Notes", lead.notes],
  ];

  return (
    <div className="flex flex-col gap-6">
      {waiting && (
        <div className="flex flex-wrap gap-2">
          <AppButton
            icon={Check}
            loading={busy && !rejecting && !mergeInto}
            onClick={() => act(() => acceptSuggestedLeadAction(lead.id), "Lead accepted")}
          >
            Accept
          </AppButton>
          <AppButton
            variant="secondary"
            icon={X}
            onClick={() => setRejecting(true)}
            disabled={busy}
          >
            Reject
          </AppButton>
          <AppButton
            variant="tertiary"
            icon={GitMerge}
            onClick={() => setMerging((m) => !m)}
            aria-expanded={merging}
            disabled={busy}
          >
            Merge
          </AppButton>
        </div>
      )}
      {waiting && (
        <p className="text-mute -mt-3 text-xs">
          Accept makes it a new lead{lead.owner ? ` for ${lead.owner}` : ""}. Reject keeps it out of
          the lists with your reason.
        </p>
      )}

      {waiting && merging && <MergePicker leadId={lead.id} onPick={setMergeInto} />}

      {lead.status === "REJECTED" && canRestore && (
        <div className="flex flex-col gap-2">
          <AppButton
            variant="secondary"
            icon={RotateCcw}
            loading={busy}
            className="self-start"
            onClick={() => act(() => restoreRejectedLeadAction(lead.id), "Lead restored")}
          >
            Restore
          </AppButton>
          <p className="text-mute text-xs">
            Restore makes it a new lead again{lead.owner ? ` for ${lead.owner}` : ""}, back in the
            lists and counts.
          </p>
        </div>
      )}

      <dl className="grid gap-3 text-sm sm:grid-cols-2">
        {facts
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k} className={cn(k === "Notes" || k === "Reason" ? "sm:col-span-2" : "")}>
              <dt className="text-mute text-xs">{k}</dt>
              <dd className="break-words whitespace-pre-line">{v}</dd>
            </div>
          ))}
      </dl>

      {!review ? (
        <p role="alert" className="text-mute text-sm">
          The evidence and messages didn&apos;t load. Close and open the lead again.
        </p>
      ) : (
        <>
          <Section title="Evidence" count={review.evidence.length}>
            {review.evidence.length === 0 ? (
              <p className="text-mute text-sm">No evidence was stored with this lead.</p>
            ) : (
              <ol className="flex flex-col gap-2.5">
                {review.evidence.map((e) => (
                  <li key={e.id} className="bg-soft rounded-2xl px-4 py-3 text-sm">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                      <Pill>{e.kind.toLowerCase()}</Pill>
                      <span className="text-mute">
                        <When at={e.capturedAt} />
                      </span>
                      {e.url && (
                        <a
                          href={e.url}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          className="inline-flex min-w-0 items-center gap-1 font-semibold underline underline-offset-2"
                        >
                          <span className="truncate">{e.title ?? hostOf(e.url)}</span>
                          <ExternalLink aria-hidden className="size-3 shrink-0" />
                          <span className="sr-only">(opens in a new tab)</span>
                        </a>
                      )}
                    </div>
                    <blockquote className="border-ink/30 mt-2 border-l-2 pl-3 break-words">
                      {e.snippet}
                    </blockquote>
                  </li>
                ))}
              </ol>
            )}
          </Section>

          <Section title="Conversation" count={review.messages.length}>
            {review.messages.length === 0 ? (
              <p className="text-mute text-sm">No messages on this lead.</p>
            ) : (
              <ol className="flex flex-col gap-2">
                {review.messages.map((m) => (
                  <li
                    key={m.id}
                    className={cn(
                      "max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm",
                      m.direction === "IN" ? "bg-soft self-start" : "bg-ink text-shell self-end",
                    )}
                  >
                    <p className="break-words whitespace-pre-line">{m.body}</p>
                    <p
                      className={cn(
                        "mt-1 text-xs",
                        m.direction === "IN" ? "text-mute" : "opacity-70",
                      )}
                    >
                      {m.direction === "IN"
                        ? "From them"
                        : m.automated
                          ? "Automated assistant"
                          : "From us"}{" "}
                      · {CHANNEL_LABEL[m.channel]} · <When at={m.sentAt} time />
                    </p>
                    {m.sources.length > 0 && (
                      <p className="mt-1 text-xs opacity-80">
                        From:{" "}
                        {m.sources.map((src, i) => (
                          <span key={`${src.href}:${src.label}`}>
                            {i > 0 && ", "}
                            <Link href={src.href} className="font-semibold underline">
                              {src.label}
                            </Link>
                          </span>
                        ))}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </Section>

          {review.handovers.length > 0 && (
            <Section title="Handed over by the AI agent" count={review.handovers.length}>
              <ol className="flex flex-col gap-2">
                {review.handovers.map((h) => (
                  <li key={h.id} className="border-line rounded-2xl border px-3.5 py-2.5 text-sm">
                    <p className="font-semibold">{h.reasonLabel}</p>
                    <p className="text-mute mt-1 text-xs break-words whitespace-pre-line">
                      {h.summary}
                    </p>
                    <p className="text-mute mt-1 text-xs">
                      <When at={h.at} time />
                    </p>
                  </li>
                ))}
              </ol>
            </Section>
          )}

          {review.enriched.length > 0 && (
            <Section title="Found about them" count={review.enriched.length}>
              <dl className="flex flex-col gap-2.5 text-sm">
                {review.enriched.map((f) => (
                  <div key={f.field} className="border-line rounded-2xl border px-4 py-3">
                    <dt className="text-mute text-xs">{fieldLabel(f.field)}</dt>
                    <dd className="font-semibold break-words">{f.value}</dd>
                    <dd className="text-mute mt-1 text-xs break-words">
                      {f.quote && <q>{f.quote}</q>}
                      {f.url ? (
                        <>
                          {f.quote && " "}from{" "}
                          <a
                            href={f.url}
                            target="_blank"
                            rel="noopener noreferrer nofollow"
                            className="underline underline-offset-2"
                          >
                            {hostOf(f.url)}
                          </a>
                        </>
                      ) : (
                        !f.quote && "Where it came from was not recorded"
                      )}
                      {f.at && (
                        <>
                          , <When at={f.at} />
                        </>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            </Section>
          )}

          {waiting && review.mergeSuggestions.length > 0 && (
            <Section title="Looks like" count={review.mergeSuggestions.length}>
              <ul className="flex flex-col gap-2">
                {review.mergeSuggestions.map((s) => (
                  <li
                    key={s.leadId}
                    className="border-line flex flex-wrap items-center gap-2 rounded-2xl border px-4 py-3 text-sm"
                  >
                    <span className="mr-auto min-w-0">
                      <span className="block font-semibold">{s.company}</span>
                      <span className="text-mute block text-xs">
                        {s.contactName} · {MERGE_REASON[s.reason] ?? s.reason}
                      </span>
                    </span>
                    <AppButton
                      size="sm"
                      variant="secondary"
                      icon={GitMerge}
                      onClick={() =>
                        setMergeInto({
                          id: s.leadId,
                          company: s.company,
                          contactName: s.contactName,
                          status: "NEW",
                        })
                      }
                    >
                      Merge into this
                    </AppButton>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          <Identities leadId={lead.id} identities={review.identities} editable={waiting} />
        </>
      )}

      <ConfirmDialog
        open={rejecting}
        onOpenChange={(o) => {
          setRejecting(o);
          if (!o) reason.reset();
        }}
        title={`Reject ${lead.company}?`}
        description="It leaves the queue with this reason, which is kept for the lead source reports."
        actionLabel="Reject"
        busyLabel="Rejecting…"
        icon={X}
        busy={busy}
        actionDisabled={!reason.value}
        onConfirm={() =>
          act(() => rejectSuggestedLeadAction(lead.id, { reason: reason.value }), "Lead rejected")
        }
      >
        <RejectReasonPicker state={reason} />
      </ConfirmDialog>

      <ConfirmDialog
        open={!!mergeInto}
        onOpenChange={(o) => !o && setMergeInto(null)}
        title={`Merge into ${mergeInto?.company ?? "this lead"}?`}
        description={`Its evidence, messages and channel ids move to ${mergeInto?.company ?? "that lead"} (${mergeInto?.contactName ?? ""}), and this suggestion closes.`}
        actionLabel="Merge"
        busyLabel="Merging…"
        icon={GitMerge}
        busy={busy}
        onConfirm={() =>
          mergeInto &&
          act(
            () => mergeSuggestedLeadAction(lead.id, { intoLeadId: mergeInto.id }),
            `Merged into ${mergeInto.company}`,
          )
        }
      />
    </div>
  );
}

const SEARCH_DELAY_MS = 250;

/** Finds the open lead to merge into, by company, contact or email. */
function MergePicker({ leadId, onPick }: { leadId: string; onPick: (t: MergeTarget) => void }) {
  const [q, setQ] = useState("");
  const [state, setState] = useState<MergeTarget[] | "loading" | "error">("loading");

  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      setState("loading");
      const res = await searchMergeTargetsAction(leadId, q);
      if (live) setState(res.ok ? res.data : "error");
    }, SEARCH_DELAY_MS);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [leadId, q]);

  return (
    <div className="border-line flex flex-col gap-2.5 rounded-2xl border p-4">
      <label className="flex flex-col gap-1.5">
        <span className="text-[13px] font-semibold">Merge into which lead</span>
        <input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search company, contact or email"
          autoFocus
          className="bg-soft focus:border-ink focus:bg-card h-11 rounded-full border-[1.5px] border-transparent px-4 text-sm outline-none"
        />
      </label>
      {state === "loading" ? (
        <p className="text-mute text-sm" aria-live="polite">
          Searching…
        </p>
      ) : state === "error" ? (
        <p role="alert" className="text-danger text-sm">
          The search didn&apos;t work. Try again.
        </p>
      ) : state.length === 0 ? (
        <p className="text-mute text-sm" aria-live="polite">
          No open lead matches. Accept this one instead, or try another name.
        </p>
      ) : (
        <ul aria-label="Leads to merge into" className="flex flex-col gap-1.5">
          {state.map((t) => (
            <li key={t.id}>
              <button
                type="button"
                onClick={() => onPick(t)}
                className="hover:border-ink focus-visible:border-ink border-line flex w-full items-center gap-2 rounded-2xl border px-3.5 py-2.5 text-left text-sm outline-none"
              >
                <span className="mr-auto min-w-0">
                  <span className="block truncate font-semibold">{t.company}</span>
                  <span className="text-mute block truncate text-xs">{t.contactName}</span>
                </span>
                <Pill>{LEAD_STATUS_LABEL[t.status]}</Pill>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The person's ids on each channel: a wrong match is unlinked, a missing one linked. */
function Identities({
  leadId,
  identities,
  editable,
}: {
  leadId: string;
  identities: LeadReview["identities"];
  editable: boolean;
}) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [kind, setKind] = useState<IdentityKind>("EMAIL");
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  function link(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const res = await linkLeadIdentityAction(leadId, { kind, value });
      if (!res.ok) {
        setError(res.error.fields?.value ?? res.error.message);
        return;
      }
      setError(null);
      setValue("");
      notify.success("Id linked");
      router.refresh();
    });
  }
  function unlink(id: string) {
    start(async () => {
      const res = await unlinkLeadIdentityAction(leadId, id);
      if (!res.ok) notify.error(res.error.message);
      else {
        notify.success("Id unlinked");
        router.refresh();
      }
    });
  }

  return (
    <Section title="Channel ids" count={identities.length}>
      {identities.length === 0 ? (
        <p className="text-mute text-sm">No channel ids on this lead.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {identities.map((i) => (
            <li
              key={i.id}
              className="bg-soft flex items-center gap-2 rounded-full py-1.5 pr-1.5 pl-4 text-sm"
            >
              <span className="text-mute w-20 shrink-0 text-xs">{IDENTITY_LABEL[i.kind]}</span>
              <span className="mr-auto min-w-0 truncate font-mono text-[13px]">{i.value}</span>
              {editable && (
                <AppButton
                  size="sm"
                  variant="ghost"
                  icon={Unlink}
                  disabled={busy}
                  onClick={() => unlink(i.id)}
                  aria-label={`Unlink ${IDENTITY_LABEL[i.kind]} ${i.value}`}
                >
                  Unlink
                </AppButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <form
          onSubmit={link}
          aria-label="Link a channel id"
          className="flex flex-wrap items-start gap-2"
          noValidate
        >
          <label className="sr-only" htmlFor={`id-kind-${leadId}`}>
            Kind of id
          </label>
          <select
            id={`id-kind-${leadId}`}
            value={kind}
            onChange={(e) => setKind(e.target.value as IdentityKind)}
            className="bg-soft focus:border-ink h-[34px] rounded-full border-[1.5px] border-transparent px-3 text-[13px] outline-none"
          >
            {IDENTITY_KINDS.map((k) => (
              <option key={k} value={k}>
                {IDENTITY_LABEL[k]}
              </option>
            ))}
          </select>
          <div className="flex min-w-[160px] flex-1 flex-col gap-1">
            <label className="sr-only" htmlFor={`id-value-${leadId}`}>
              Id to link
            </label>
            <input
              id={`id-value-${leadId}`}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setError(null);
              }}
              placeholder="Email, number or handle"
              aria-invalid={!!error}
              aria-describedby={error ? `id-error-${leadId}` : undefined}
              className={cn(
                "bg-soft focus:border-ink h-[34px] rounded-full border-[1.5px] border-transparent px-3.5 text-[13px] outline-none",
                error && "border-danger",
              )}
            />
            {error && (
              <span id={`id-error-${leadId}`} className="text-danger pl-1 text-xs">
                {error}
              </span>
            )}
          </div>
          <AppButton
            type="submit"
            size="sm"
            variant="secondary"
            icon={Link2}
            loading={busy}
            disabled={!value.trim()}
          >
            Link
          </AppButton>
        </form>
      )}
    </Section>
  );
}
