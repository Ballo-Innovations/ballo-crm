"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Merge } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { useWord } from "@/components/industry/industry-provider";
import { cn } from "@/lib/utils";
import { mergeRecordsAction } from "@/modules/duplicates/actions";
import { RULE_LABEL } from "@/modules/duplicates/service";
import {
  DUPLICATE_ENTITIES,
  type DupRecord,
  type DuplicateEntity,
  type DuplicatePair,
  type DuplicatesView,
} from "@/modules/duplicates/types";

const SLUG = { LEAD: "leads", CONTACT: "contacts", ACCOUNT: "accounts" } as const;
const NOUN = { LEAD: "lead", CONTACT: "contact", ACCOUNT: "account" } as const;

/** Each record type in the organisation's words (E20-04): "Members", "member". */
function useEntityLabel() {
  const w = useWord();
  return (e: DuplicateEntity) => ({
    one: w(NOUN[e], { lower: true }),
    many: w(NOUN[e], { plural: true }),
  });
}

/**
 * Leads, Duplicates (E18-04, moved from Settings): likely duplicate leads, contacts or accounts with the rule that
 * matched and a score; review a pair, pick which record to keep and which value to keep per
 * field, and merge.
 */
export function DuplicatesTab({ view }: { view: DuplicatesView | "error" }) {
  const router = useRouter();
  const entityLabel = useEntityLabel();
  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't look for duplicates" onRetry={() => router.refresh()} />
      </section>
    );
  }
  return (
    <section className="bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-mute max-w-[560px] text-sm">
          Records that share an email, a phone, a company name or a website. Merging keeps one,
          moves everything linked to the other onto it, and records what was merged.
        </p>
        <nav aria-label="Record type" className="flex gap-1.5">
          {DUPLICATE_ENTITIES.map((e) => (
            <Link
              key={e}
              href={`/leads?view=duplicates&dt=${SLUG[e]}`}
              aria-current={view.entity === e ? "page" : undefined}
              className={cn(
                "rounded-full px-3.5 py-1.5 text-sm font-semibold",
                view.entity === e ? "bg-ink text-shell" : "bg-soft hover:bg-line",
              )}
            >
              {entityLabel(e).many}
            </Link>
          ))}
        </nav>
      </div>
      {view.pairs.length === 0 ? (
        <EmptyState
          title={`No likely duplicate ${entityLabel(view.entity).many.toLowerCase()}`}
          text="Nothing shares an email, a phone, a company name or a website right now."
          actions={null}
        />
      ) : (
        <ul aria-label="Likely duplicates" className="flex flex-col gap-3">
          {view.pairs.map((p) => (
            <PairCard key={`${p.a.id}|${p.b.id}`} pair={p} view={view} />
          ))}
        </ul>
      )}
    </section>
  );
}

function Side({ r, label }: { r: DupRecord; label: string }) {
  return (
    <div className="bg-card min-w-0 rounded-2xl px-3 py-2">
      <span className="text-mute block text-xs font-semibold tracking-wide uppercase">{label}</span>
      <span className="block truncate text-sm font-semibold">{r.title}</span>
      <span className="text-mute block truncate text-xs">{r.subtitle || "No other details"}</span>
    </div>
  );
}

function PairCard({ pair, view }: { pair: DuplicatePair; view: DuplicatesView }) {
  const [open, setOpen] = useState(false);
  return (
    <li
      className="bg-soft flex min-w-0 flex-col gap-2.5 rounded-[22px] p-3.5"
      data-duplicate-pair={`${pair.a.title} | ${pair.b.title}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        {pair.rules.map((r) => (
          <Pill key={r} strong>
            {RULE_LABEL[r]}
          </Pill>
        ))}
        <span className="text-mute text-xs" data-duplicate-score>
          Score {pair.score}
        </span>
        {!open && (
          <AppButton size="sm" className="ml-auto" icon={Merge} onClick={() => setOpen(true)}>
            Review merge
          </AppButton>
        )}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Side r={pair.a} label="Older" />
        <Side r={pair.b} label="Newer" />
      </div>
      {open && <MergePanel pair={pair} view={view} onCancel={() => setOpen(false)} />}
    </li>
  );
}

function MergePanel({
  pair,
  view,
  onCancel,
}: {
  pair: DuplicatePair;
  view: DuplicatesView;
  onCancel: () => void;
}) {
  const router = useRouter();
  const [keepA, setKeepA] = useState(true);
  const keep = keepA ? pair.a : pair.b;
  const other = keepA ? pair.b : pair.a;
  const differing = view.fieldLabels.filter(
    (f) => (keep.fields[f.key] ?? null) !== (other.fields[f.key] ?? null),
  );
  const [take, setTake] = useState<Record<string, "keep" | "merge">>({});
  const [confirming, setConfirming] = useState(false);
  const [busy, start] = useTransition();
  const one = useEntityLabel()(view.entity).one;

  return (
    <form
      aria-label={`Merge ${pair.a.title} and ${pair.b.title}`}
      className="bg-card flex flex-col gap-3 rounded-2xl p-3"
      onSubmit={(e) => {
        e.preventDefault();
        setConfirming(true);
      }}
    >
      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1 text-[13px] font-semibold">Keep</legend>
        {[pair.a, pair.b].map((r, i) => (
          <label key={r.id} className="flex min-h-10 items-center gap-2 text-sm">
            <input
              type="radio"
              name="keep"
              checked={keepA === (i === 0)}
              onChange={() => {
                setKeepA(i === 0);
                setTake({});
              }}
              className="size-4"
            />
            {r.title} <span className="text-mute text-xs">({i === 0 ? "older" : "newer"})</span>
          </label>
        ))}
      </fieldset>
      {differing.length === 0 ? (
        <p className="text-mute text-sm">The two have the same details; only the links move.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-sm">
            <caption className="mb-1 text-left text-[13px] font-semibold">
              Where they differ, pick the value to keep
            </caption>
            <thead>
              <tr className="text-mute text-left text-xs">
                <th scope="col" className="py-1 font-medium">
                  Field
                </th>
                <th scope="col" className="py-1 font-medium">
                  Kept {one}
                </th>
                <th scope="col" className="py-1 font-medium">
                  The other
                </th>
              </tr>
            </thead>
            <tbody>
              {differing.map((f) => (
                <tr key={f.key} data-merge-field={f.key}>
                  <th scope="row" className="py-1.5 pr-2 text-left font-semibold">
                    {f.label}
                  </th>
                  {(["keep", "merge"] as const).map((side) => (
                    <td key={side} className="py-1.5 pr-2">
                      <label className="flex items-center gap-2">
                        <input
                          type="radio"
                          name={`f-${f.key}`}
                          checked={(take[f.key] ?? "keep") === side}
                          onChange={() => setTake((t) => ({ ...t, [f.key]: side }))}
                          aria-label={`${f.label}: ${(side === "keep" ? keep : other).fields[f.key] ?? "blank"}`}
                          className="size-4"
                        />
                        <span
                          className={cn(
                            !(side === "keep" ? keep : other).fields[f.key] && "text-mute",
                          )}
                        >
                          {(side === "keep" ? keep : other).fields[f.key] ?? "blank"}
                        </span>
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        <AppButton type="submit" size="sm" icon={Merge}>
          Merge into {keep.title}
        </AppButton>
        <AppButton type="button" size="sm" variant="secondary" onClick={onCancel}>
          Cancel
        </AppButton>
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        destructive
        icon={Merge}
        title={`Merge ${other.title} into ${keep.title}?`}
        description={`Everything linked to ${other.title} moves to ${keep.title}, and ${other.title} is removed. An admin can see what was merged in the audit log.`}
        actionLabel="Merge"
        busyLabel="Merging"
        busy={busy}
        onConfirm={() =>
          start(async () => {
            const res = await mergeRecordsAction({
              entity: view.entity,
              keepId: keep.id,
              mergeId: other.id,
              take,
            }).catch(() => null);
            setConfirming(false);
            if (!res?.ok) {
              notify.error(res?.error.message ?? "The merge didn't happen. Nothing changed.");
              return;
            }
            const moved = Object.values(res.data.moved).reduce((n, c) => n + c, 0);
            notify.success(`Merged. ${moved} linked ${moved === 1 ? "record" : "records"} moved.`);
            router.refresh();
          })
        }
      />
    </form>
  );
}
