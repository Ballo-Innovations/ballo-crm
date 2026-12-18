"use client";

// The report builder's input views (design system, "AI input modes on forms"): Ask in words,
// which builds a new report, and Chat and refine, where each message changes the one on screen.
// There is no form view; the summary under them shows what the report is and lets filters go.

import { useState, useTransition } from "react";
import { MessagesSquare, Sparkles, X } from "lucide-react";

import { AiButton, InputViews } from "@/components/assist/input-views";
import { useFeature, useVocabulary, useWord } from "@/components/industry/industry-provider";
import { reportFromWordsAction } from "@/modules/assist/actions";
import {
  fieldLabel,
  fieldOf,
  filterValueLabel,
  measureLabel,
  sourceLabel,
} from "@/modules/reports/service";
import {
  FILTER_OP_LABEL,
  type ReportDefinition,
  type ReportField,
  type ReportLabels,
} from "@/modules/reports/types";

const INPUT =
  "bg-soft focus:border-ink focus:bg-card h-[50px] min-w-0 flex-1 rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";

/**
 * Example requests in the organisation's words (page review): a school asks about enquiries
 * and admissions. The contracts example makes way for one on engagements when contracts are off.
 */
function useExamples(): string[] {
  const w = useWord();
  const contractsOn = useFeature("contracts");
  const deal = w("deal", { lower: true });
  const deals = w("deal", { plural: true, lower: true });
  return [
    `Total ${deal} value by owner`,
    `How many qualified ${w("lead", { plural: true, lower: true })} per month`,
    `Gold ${deals} over 1m`,
    contractsOn
      ? `${w("contract", { plural: true })} by status`
      : `${w("engagement", { plural: true })} by type`,
  ];
}

function useWords(onBuilt: (d: ReportDefinition) => void) {
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  function ask(text: string, base: ReportDefinition | null, then?: (reply: string) => void) {
    if (!text.trim()) return setProblem("Say what you want to see.");
    setProblem(null);
    start(async () => {
      const res = await reportFromWordsAction(text, base).catch(() => null);
      if (!res?.ok) {
        const msg = res?.error.message ?? "That didn't work. Try again.";
        setProblem(msg);
        then?.(msg);
        return;
      }
      if (res.data.cannot) {
        setProblem(then ? null : res.data.cannot);
        then?.(res.data.cannot);
        return;
      }
      if (res.data.unchanged) {
        const msg = 'I didn\'t see anything to change. Try "only gold ones" or "as a line chart".';
        setProblem(then ? null : msg);
        then?.(msg);
        return;
      }
      onBuilt(res.data.definition);
      then?.(
        `${res.data.source === "brutus" ? "Done" : "Done (read without Brutus)"}: ${res.data.understood.join(", ") || "updated"}.`,
      );
    });
  }
  return { ask, pending, problem };
}

function AskView({ onBuilt }: { onBuilt: (d: ReportDefinition) => void }) {
  const [text, setText] = useState("");
  const { ask, pending, problem } = useWords(onBuilt);
  const examples = useExamples();
  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          ask(text, null);
        }}
      >
        <input
          aria-label="Describe the report"
          placeholder={`What do you want to see? For example: ${examples[0]!.toLowerCase()}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className={INPUT}
        />
        <AiButton pending={pending} type="submit">
          Build it
        </AiButton>
      </form>
      <div className="flex flex-wrap gap-1.5" aria-label="Examples">
        {examples.map((ex) => (
          <button
            key={ex}
            type="button"
            onClick={() => {
              setText(ex);
              ask(ex, null);
            }}
            className="ring-line hover:ring-ink rounded-full px-3 py-1 text-[13px] font-semibold ring-1"
          >
            {ex}
          </button>
        ))}
      </div>
      {problem && <p className="text-danger text-[13px]">{problem}</p>}
    </div>
  );
}

type Line = { who: "you" | "brutus"; text: string };

function ChatView({
  def,
  onBuilt,
}: {
  def: ReportDefinition;
  onBuilt: (d: ReportDefinition) => void;
}) {
  const [text, setText] = useState("");
  const [lines, setLines] = useState<Line[]>([
    {
      who: "brutus",
      text: 'Tell me what to change: "only gold ones", "by stage", "as a line chart".',
    },
  ]);
  const { ask, pending } = useWords(onBuilt);
  function send() {
    const t = text.trim();
    if (!t) return;
    setLines((l) => [...l, { who: "you", text: t }]);
    setText("");
    ask(t, def, (reply) => setLines((l) => [...l, { who: "brutus", text: reply }]));
  }
  return (
    <div className="flex flex-col gap-3">
      <ol
        className="flex max-h-56 flex-col gap-2 overflow-y-auto"
        aria-label="Conversation"
        aria-live="polite"
      >
        {lines.map((l, i) => (
          <li
            key={i}
            className={
              l.who === "you"
                ? "bg-ink text-shell self-end rounded-2xl px-3.5 py-2 text-[14px]"
                : "bg-soft self-start rounded-2xl px-3.5 py-2 text-[14px]"
            }
          >
            {l.text}
          </li>
        ))}
        {pending && (
          <li className="bg-soft text-mute self-start rounded-2xl px-3.5 py-2 text-[14px]">…</li>
        )}
      </ol>
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input
          aria-label="Change the report"
          placeholder="Change it, for example: only gold ones"
          value={text}
          onChange={(e) => setText(e.target.value)}
          className={INPUT}
        />
        <AiButton pending={pending} type="submit">
          Send
        </AiButton>
      </form>
    </div>
  );
}

export function ReportWords({
  def,
  onBuilt,
}: {
  def: ReportDefinition;
  onBuilt: (d: ReportDefinition) => void;
}) {
  return (
    <InputViews
      views={[
        {
          key: "ask",
          label: "Ask in words",
          icon: Sparkles,
          content: <AskView onBuilt={onBuilt} />,
        },
        {
          key: "chat",
          label: "Chat and refine",
          icon: MessagesSquare,
          content: <ChatView def={def} onBuilt={onBuilt} />,
        },
      ]}
    />
  );
}

/**
 * What the report is, in words, with each filter removable. Values read as the cells do, and the
 * source and fields in the organisation's words ("Count of enquiries by section", page review).
 */
export function ReportSummary({
  def,
  onRemoveFilter,
  labels,
}: {
  def: ReportDefinition;
  onRemoveFilter: (index: number) => void;
  /** The organisation's names for stored keys, its stage names (page review). */
  labels?: ReportLabels;
}) {
  const v = useVocabulary();
  const name = (f: ReportField) => fieldLabel(def.source, f, v);
  const source = sourceLabel(def.source, v);
  const group = def.groupBy ? fieldOf(def.source, def.groupBy) : undefined;
  const measure = def.measure.field ? fieldOf(def.source, def.measure.field) : undefined;
  const what =
    def.measure.fn === "count" || !measure
      ? `Count of ${source.toLowerCase()}`
      : `${measureLabel(def, v)} on ${source.toLowerCase()}`;
  const columns = def.columns
    .map((c) => {
      const f = fieldOf(def.source, c);
      return f ? name(f) : c;
    })
    .join(", ");
  return (
    <div className="flex flex-col gap-2" data-testid="report-summary">
      <p className="text-[14px]">
        <span className="font-semibold">{group ? what : source}</span>
        {group && ` by ${name(group).toLowerCase()}${group.kind === "date" ? " (month)" : ""}`}
        {group && def.view !== "table" && `, as a ${def.view} chart`}
        {!group && <span className="text-mute"> · columns: {columns}</span>}
      </p>
      {def.filters.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Filters">
          {def.filters.map((f, i) => {
            const field = fieldOf(def.source, f.field);
            const label = `${field ? name(field) : f.field} ${FILTER_OP_LABEL[f.op]} ${filterValueLabel(field, f.value, labels)}`;
            return (
              <li
                key={i}
                className="bg-soft flex items-center gap-1 rounded-full py-1 pr-1 pl-3 text-[13px] font-semibold"
              >
                {label}
                <button
                  type="button"
                  aria-label={`Remove filter: ${label}`}
                  onClick={() => onRemoveFilter(i)}
                  className="hover:bg-line grid size-6 place-items-center rounded-full"
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-mute text-[13px]">Every record you can see is included.</p>
      )}
    </div>
  );
}
