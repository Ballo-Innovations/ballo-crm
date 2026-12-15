"use client";

import { useEffect, useState } from "react";
import { Globe } from "lucide-react";

import { useFormat } from "@/components/shared/organisation-locale";
import { GhostRows } from "@/components/shared/page-states";
import { accountVisitsAction, leadVisitsAction } from "@/modules/sitevisits/actions";
import type { PersonVisits } from "@/modules/sitevisits/types";

type Person = { id: string; name: string | null; visits: PersonVisits };
type State =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; tracking: boolean; people: Person[] };

const CHIP = "bg-soft text-mute rounded-full px-2 py-0.5 text-[11px] font-medium whitespace-nowrap";

/**
 * Website visits on a lead or an account (E17-06): each visit with the pages opened, newest
 * first. Only people who are known appear; anonymous visitors are never listed. The panel is
 * left out when tracking is off and there is nothing to show.
 */
export function VisitsPanel({ type, id }: { type: "lead" | "account"; id: string }) {
  const fmt = useFormat();
  const [state, setState] = useState<State>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setState({ status: "loading" });
    (type === "lead" ? leadVisitsAction(id) : accountVisitsAction(id))
      .then((res) => {
        if (!live) return;
        setState(res.ok ? { status: "ready", ...res.data } : { status: "error" });
      })
      .catch(() => live && setState({ status: "error" }));
    return () => {
      live = false;
    };
  }, [type, id, attempt]);

  if (state.status === "ready" && !state.tracking && state.people.length === 0) return null;

  return (
    <section aria-label="Website visits" className="border-line flex flex-col gap-3 border-t pt-4">
      <h3 className="flex items-center gap-2 text-sm font-semibold">
        <Globe aria-hidden className="size-4" />
        Website visits
      </h3>
      {state.status === "loading" ? (
        <GhostRows count={2} />
      ) : state.status === "error" ? (
        <p className="text-mute text-sm">
          The visits didn&apos;t load.{" "}
          <button
            type="button"
            className="text-ink font-semibold underline"
            onClick={() => setAttempt((n) => n + 1)}
          >
            Try again
          </button>
        </p>
      ) : state.people.length === 0 ? (
        <p className="text-mute text-sm">
          {type === "lead"
            ? "No visits yet. They show here once this lead opens your website from a tracked link or sends your form."
            : "No visits yet from this account's contacts."}
        </p>
      ) : (
        <div className="flex flex-col gap-4">
          {state.people.map((person) => (
            <div key={person.id} className="flex flex-col gap-2">
              <p className="text-mute text-xs">
                {person.name ? `${person.name} · ` : ""}
                {person.visits.recentViews} {person.visits.recentViews === 1 ? "page" : "pages"} in
                the last 30 days
                {person.visits.lastSeenAt
                  ? ` · last seen ${fmt.dateTime(person.visits.lastSeenAt)}`
                  : ""}
              </p>
              <ol className="flex flex-col gap-2">
                {person.visits.sessions.map((s) => (
                  <li
                    key={new Date(s.startedAt).toISOString()}
                    className="border-line rounded-xl border px-3 py-2 text-sm"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{fmt.dateTime(s.startedAt)}</span>
                      <span className={CHIP}>
                        {s.views.length} {s.views.length === 1 ? "page" : "pages"}
                      </span>
                      {s.highIntent && (
                        <span className="bg-ink text-card rounded-full px-2 py-0.5 text-[11px] font-medium">
                          High intent
                        </span>
                      )}
                    </div>
                    <ul className="text-mute mt-1 flex flex-col gap-0.5 text-xs">
                      {s.views.map((v, i) => (
                        <li key={i} className="flex min-w-0 gap-2">
                          <span className="shrink-0 tabular-nums">{fmt.time(v.at)}</span>
                          <span className="min-w-0 truncate" title={v.title ?? v.path}>
                            {v.title ? `${v.title} (${v.path})` : v.path}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ol>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
