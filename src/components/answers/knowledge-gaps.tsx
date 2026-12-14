"use client";

// E16-02: the questions Brutus could not answer from the knowledge base. An admin or manager
// writes the answer into a sheet, a battlecard or an objection, then marks the question done.

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { useFormat } from "@/components/shared/organisation-locale";
import { EmptyState, ErrorState } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { resolveGapAction } from "@/modules/answers/actions";
import type { GapRow, GapsView } from "@/modules/answers/types";

const CHANNEL_LABEL: Record<string, string> = {
  chat: "Asked Brutus",
  draft: "While drafting a reply",
};

/** Where it was asked: Brutus chat, a draft, or a customer on a channel. */
const whereAsked = (channel: string) =>
  CHANNEL_LABEL[channel] ?? `A customer on ${channel.toLowerCase().replace(/_/g, " ")}`;

export function KnowledgeGaps({ view }: { view: GapsView | "error" }) {
  const router = useRouter();
  const fmt = useFormat();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [, start] = useTransition();

  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="The questions didn't load" onRetry={() => router.refresh()} />
      </section>
    );
  }

  function resolve(row: GapRow) {
    setBusyId(row.id);
    start(async () => {
      const res = await resolveGapAction(row.id).catch(() => null);
      setBusyId(null);
      if (res?.ok) {
        notify.success("Marked as answered");
        router.refresh();
      } else {
        notify.error((res && !res.ok && res.error.message) || "That didn't save. Try again.");
      }
    });
  }

  return (
    <section
      aria-labelledby="gaps-title"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div>
        <h2 id="gaps-title" className="text-lg font-semibold">
          Questions Brutus could not answer
        </h2>
        <p className="text-mute max-w-[640px] text-sm">
          Brutus answers product questions only from your sheets, prices, battlecards and objection
          answers. These had no answer there. Add the answer, then mark the question as answered.
        </p>
      </div>

      {view.open.length === 0 ? (
        <EmptyState
          title="Nothing is waiting"
          text="When someone asks Brutus a product question your knowledge base cannot answer, it shows here."
          actions={
            <AppButton variant="secondary" onClick={() => router.push("/products")}>
              Open the sheets
            </AppButton>
          }
        />
      ) : (
        <ul className="flex flex-col gap-2">
          {view.open.map((row) => (
            <li
              key={row.id}
              className="border-line flex flex-col gap-3 rounded-3xl border p-4 md:flex-row md:items-center md:justify-between"
            >
              <div className="min-w-0">
                <p className="font-semibold break-words">{row.question}</p>
                <p className="text-mute mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                  <span>{whereAsked(row.channel)}</span>
                  {row.askedBy && <span>by {row.askedBy}</span>}
                  <span>last on {fmt.date(row.lastAskedAt)}</span>
                  {row.timesAsked > 1 && <Pill>{`Asked ${row.timesAsked} times`}</Pill>}
                </p>
              </div>
              <AppButton
                variant="secondary"
                icon={Check}
                loading={busyId === row.id}
                onClick={() => resolve(row)}
                aria-label={`Mark as answered: ${row.question}`}
                className="shrink-0 self-start md:self-center"
              >
                Mark as answered
              </AppButton>
            </li>
          ))}
        </ul>
      )}

      {view.closed.length > 0 && (
        <details className="text-sm">
          <summary className="text-mute cursor-pointer font-semibold">
            {`Answered (${view.closed.length})`}
          </summary>
          <ul className="mt-2 flex flex-col gap-1.5">
            {view.closed.map((row) => (
              <li key={row.id} className="text-mute">
                <span className="text-ink">{row.question}</span>
                {row.resolvedAt &&
                  `, answered ${fmt.date(row.resolvedAt)}${row.resolvedBy ? ` by ${row.resolvedBy}` : ""}`}
              </li>
            ))}
          </ul>
        </details>
      )}

      <p className="text-mute text-sm">
        Answers live in{" "}
        <Link href="/products" className="text-ink font-semibold underline">
          product sheets
        </Link>
        ,{" "}
        <Link href="/competitors" className="text-ink font-semibold underline">
          battlecards
        </Link>{" "}
        and the{" "}
        <Link href="/playbook" className="text-ink font-semibold underline">
          playbook
        </Link>
        .
      </p>
    </section>
  );
}
