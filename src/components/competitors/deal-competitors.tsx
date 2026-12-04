"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { X } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { GhostRows } from "@/components/shared/page-states";
import { getDealCompetitorsAction, setDealCompetitorsAction } from "@/modules/competitors/actions";
import type { Battlecard, DealCompetitors } from "@/modules/competitors/types";

type State =
  { status: "loading" } | { status: "error" } | { status: "ready"; data: DealCompetitors };

/**
 * A deal's competitors (E15-07), in its drawer: name one or more from the organisation's list
 * and read each one's battlecard. Naming any sets "competitor present" for the score.
 */
export function CompetitorsPanel({ dealId }: { dealId: string }) {
  const router = useRouter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [pick, setPick] = useState("");
  const [busy, start] = useTransition();
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await getDealCompetitorsAction(dealId).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) setState({ status: "ready", data: res.data });
    else setState((s) => (s.status === "ready" ? s : { status: "error" }));
  }, [dealId]);

  useEffect(() => {
    setState({ status: "loading" });
    void load();
  }, [load]);

  function save(ids: string[], done: string) {
    start(async () => {
      const res = await setDealCompetitorsAction(dealId, ids);
      if (!res.ok) return void notify.error(res.error.message);
      notify.success(done);
      setPick("");
      void load();
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="competitors-h" className="flex flex-col gap-2" data-competitors-panel>
      <h3 id="competitors-h" className="scroll-mt-4 text-[15px] font-semibold">
        Competitors
      </h3>
      {state.status === "loading" && <GhostRows count={1} />}
      {state.status === "error" && (
        <div className="bg-soft flex items-center justify-between gap-2 rounded-2xl px-3 py-2 text-sm">
          <span>Competitors didn&apos;t load.</span>
          <AppButton variant="ghost" size="sm" onClick={() => void load()}>
            Try again
          </AppButton>
        </div>
      )}
      {state.status === "ready" && (
        <>
          {state.data.named.length === 0 ? (
            <p className="text-mute text-sm">No competitor named on this deal.</p>
          ) : (
            state.data.named.map((c) => (
              <Card
                key={c.id}
                card={c}
                onRemove={
                  state.data.canEdit
                    ? () =>
                        save(
                          state.data.named.filter((n) => n.id !== c.id).map((n) => n.id),
                          `${c.name} removed from the deal`,
                        )
                    : null
                }
                busy={busy}
              />
            ))
          )}
          {state.data.canEdit &&
            (state.data.options.length ? (
              <form
                className="flex items-center gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!pick) return;
                  const name = state.data.options.find((o) => o.id === pick)?.name ?? "Competitor";
                  save([...state.data.named.map((n) => n.id), pick], `${name} named on the deal`);
                }}
              >
                <label className="sr-only" htmlFor={`competitor-pick-${dealId}`}>
                  Name a competitor
                </label>
                <select
                  id={`competitor-pick-${dealId}`}
                  value={pick}
                  onChange={(e) => setPick(e.target.value)}
                  className="bg-soft focus:border-ink h-[34px] min-w-0 flex-1 rounded-full border-[1.5px] border-transparent px-3 text-[13px] outline-none"
                >
                  <option value="">Name a competitor…</option>
                  {state.data.options.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                </select>
                <AppButton
                  type="submit"
                  size="sm"
                  variant="tertiary"
                  disabled={!pick}
                  loading={busy}
                >
                  Add
                </AppButton>
              </form>
            ) : (
              state.data.named.length === 0 && (
                <p className="text-mute text-xs">
                  Your organisation has no competitors listed yet. A manager adds them on the
                  Competitors page.
                </p>
              )
            ))}
        </>
      )}
    </section>
  );
}

function Card({
  card: c,
  onRemove,
  busy,
}: {
  card: Battlecard;
  onRemove: (() => void) | null;
  busy: boolean;
}) {
  const rows: [string, string][] = [
    ["Their strengths", c.strengths],
    ["Their weaknesses", c.weaknesses],
    ["How we win", c.positioning],
    ["Questions to ask", c.questions],
  ];
  return (
    <details className="bg-soft rounded-2xl px-3 py-2.5" data-battlecard={c.name} open>
      <summary className="flex cursor-pointer items-center justify-between gap-2 text-sm font-semibold">
        <span>{c.name}</span>
        {onRemove && (
          <button
            type="button"
            aria-label={`Remove ${c.name} from the deal`}
            disabled={busy}
            onClick={(e) => {
              e.preventDefault();
              onRemove();
            }}
            className="text-mute hover:text-ink hover:bg-line grid size-7 place-items-center rounded-full"
          >
            <X className="size-4" aria-hidden />
          </button>
        )}
      </summary>
      <dl className="flex flex-col gap-1.5 pt-2 text-sm">
        {rows.map(([label, text]) => (
          <div key={label}>
            <dt className="text-mute text-xs font-semibold">{label}</dt>
            <dd className="whitespace-pre-line">
              {text || <span className="text-mute italic">Not written yet</span>}
            </dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
