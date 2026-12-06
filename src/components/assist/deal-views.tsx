"use client";

// The new-deal form's AI views (design system, "AI input modes on forms"): the deal as one
// sentence with slots, and Brutus asking, from his corner, for what is still missing. Both write
// into the deal form's own fields, which the person checks before saving.

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

import { BrutusAvatar } from "@/components/brutus/brutus-avatar";
import { AiButton, useAssistFill } from "@/components/assist/input-views";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import type { DealFields } from "@/modules/assist/types";

type Slot = "accountId" | "name" | "amount" | "closeDate";

/** "2.1m", "850k", "K 1,200,000" -> 2100000, 850000, 1200000. Null when it is not an amount. */
export function amountFromWords(text: string): number | null {
  const cleaned = text.replace(/\b(zmw|kwacha|usd)\b/gi, " ").replace(/\bk(?=\s*\d)/gi, " ");
  const m = /(\d[\d,\s]*(?:\.\d+)?)\s*(k|m|million|thousand)?\b/i.exec(cleaned);
  if (!m) return null;
  const n = Number(m[1]!.replace(/[,\s]/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = (m[2] ?? "").toLowerCase();
  const scale = unit.startsWith("m") ? 1_000_000 : unit === "k" || unit === "thousand" ? 1_000 : 1;
  return Math.round(n * scale);
}

/**
 * The deal as a sentence: "<Account> wants <what> worth about <amount>, closing by <date>".
 * Each slot shows the form's value or a question; clicking one opens the form at that field.
 */
export function DealSentence({
  fields,
  accounts,
  onApply,
  onEdit,
}: {
  fields: DealFields;
  accounts: { id: string; name: string }[];
  onApply: (values: Record<string, string>, source: "brutus" | "rules") => void;
  onEdit: (field: Slot) => void;
}) {
  const fmt = useFormat();
  const [text, setText] = useState("");
  const { fill, pending } = useAssistFill("deal", (values, source) => {
    onApply(values, source);
    setText("");
  });
  const account = accounts.find((a) => a.id === fields.accountId)?.name;
  const amount = Number(fields.amount);
  const close = fields.closeDate ? fmt.date(new Date(`${fields.closeDate}T12:00:00Z`)) : "";

  const slot = (field: Slot, value: string | undefined, ask: string) => (
    <button
      type="button"
      onClick={() => onEdit(field)}
      aria-label={
        value ? `${ask.replace("?", "")}: ${value}. Change it` : `Fill in ${ask.replace("?", "")}`
      }
      className={cn(
        "focus-visible:ring-ink mx-0.5 rounded-sm border-b-2 px-1 outline-none focus-visible:ring-2",
        value ? "border-ink font-bold" : "border-bar2 text-mute font-medium",
      )}
    >
      {value || ask}
    </button>
  );

  return (
    <div className="flex flex-col gap-3">
      <p className="text-[21px] leading-[1.75] font-medium" data-testid="deal-sentence">
        {slot("accountId", account, "which account?")} wants {slot("name", fields.name, "what?")}{" "}
        {fmt.counts ? "for about" : "worth about"}{" "}
        {slot(
          "amount",
          amount > 0
            ? fmt.counts
              ? fmt.value(amount)
              : `${fmt.symbol}${amount.toLocaleString("en-ZM")}`
            : undefined,
          fmt.counts ? "how many?" : "how much?",
        )}
        , closing by {slot("closeDate", close, "when?")}
      </p>
      <input
        aria-label="Describe the deal in your own words"
        placeholder="In your own words, for example: 40 fibre links, about 2.1m, by June"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            fill(account ? `${account}: ${text}` : text);
          }
        }}
        className="bg-soft focus:border-ink focus:bg-card h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none"
      />
      <AiButton pending={pending} onClick={() => fill(account ? `${account}: ${text}` : text)}>
        Fill
      </AiButton>
    </div>
  );
}

const QUESTION: Record<Slot, string> = {
  accountId: "Which account is this deal for?",
  name: "What are they buying? I'll use it as the deal name.",
  amount: "Roughly how much is it worth a year?",
  closeDate: "When do you expect it to close?",
};
const ORDER: Slot[] = ["accountId", "name", "amount", "closeDate"];

/**
 * Brutus, from his corner, asks for the first thing the deal still lacks and fills it from the
 * answer. Dismissible; it comes back for the next missing field once the first is answered.
 */
/** The question for a missing slot; a count organisation is asked how many (E21-02). */
function questionFor(slot: Slot, unit: { many: string } | undefined): string {
  return slot === "amount" && unit
    ? `Roughly how many ${unit.many.toLowerCase()}?`
    : QUESTION[slot];
}

export function BrutusAsksMissing({
  fields,
  accounts,
  onSet,
  onApply,
}: {
  fields: DealFields;
  accounts: { id: string; name: string }[];
  onSet: (field: Slot, value: string) => void;
  onApply: (values: Record<string, string>, source: "brutus" | "rules") => void;
}) {
  const [answer, setAnswer] = useState("");
  const unitWords = useFormat().unit;
  const [dismissed, setDismissed] = useState<Slot[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const missing = ORDER.find((f) => !fields[f]?.trim() && !dismissed.includes(f));
  const { fill, pending } = useAssistFill("deal", (values, source) => {
    if (missing && !values[missing]) {
      setProblem("I couldn't read that. Try again, or skip it.");
      return;
    }
    onApply(values, source);
    setAnswer("");
    setProblem(null);
  });
  // Portalled to the page: inside the drawer, its transform would pin "fixed" to the drawer.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  if (!missing || !mounted) return null;

  const accountChips = missing === "accountId" ? accounts.slice(0, 4) : [];

  function answerIt(text: string) {
    const t = text.trim();
    if (!t || !missing) return;
    setProblem(null);
    if (missing === "name") {
      onSet("name", t.slice(0, 120));
      setAnswer("");
    } else if (missing === "amount") {
      const n = amountFromWords(t);
      if (n === null) return setProblem("Give me a number, like 850k or 2.1m.");
      onSet("amount", String(n));
      setAnswer("");
    } else if (missing === "closeDate") {
      fill(`Expected close: ${t}`);
    } else {
      fill(`Account: ${t}`);
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-label="Brutus asks"
      className="bg-card ring-line fixed right-4 bottom-24 z-50 flex w-[min(320px,calc(100vw-2rem))] gap-2.5 rounded-[22px] p-3.5 shadow-lg ring-1 md:right-7 md:bottom-24"
    >
      <BrutusAvatar size={32} />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <p className="text-[14px] font-semibold">{questionFor(missing, unitWords)}</p>
          <button
            type="button"
            aria-label="Skip this question"
            onClick={() => setDismissed((d) => [...d, missing])}
            className="text-mute hover:text-ink -mt-0.5 shrink-0"
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>
        {accountChips.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {accountChips.map((a) => (
              <button
                key={a.id}
                type="button"
                onClick={() => onSet("accountId", a.id)}
                className="ring-line hover:ring-ink rounded-full px-2.5 py-1 text-[12px] font-semibold ring-1"
              >
                {a.name}
              </button>
            ))}
          </div>
        )}
        <div className="flex gap-1.5">
          <input
            aria-label={questionFor(missing, unitWords)}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                answerIt(answer);
              }
            }}
            className="bg-soft focus:border-ink h-9 min-w-0 flex-1 rounded-full border-[1.5px] border-transparent px-3 text-[13px] outline-none"
          />
          <button
            type="button"
            disabled={pending}
            onClick={() => answerIt(answer)}
            className="bg-ink text-shell h-9 shrink-0 rounded-full px-3 text-[13px] font-semibold disabled:opacity-60"
          >
            {pending ? "…" : "Answer"}
          </button>
        </div>
        {problem && <p className="text-danger text-[12px]">{problem}</p>}
      </div>
    </div>,
    document.body,
  );
}
