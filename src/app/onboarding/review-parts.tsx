"use client";

// Onboarding, Review (E20-16): what Brutus understood, in the organisation's words, with a live
// preview of the app. Presentational: the wizard owns the state.

import { useEffect, useId, useState } from "react";
import { Check, Pencil } from "lucide-react";

import { CompassMark } from "@/components/shared/compass-mark";
import type { GoalUnit } from "@/lib/goal-unit";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { primaryNav } from "@/lib/site";
import { cn } from "@/lib/utils";
import { localiseNav } from "@/modules/industry/nav";
import { withArticle, word } from "@/modules/industry/service";
import {
  FEATURE_KEYS,
  FEATURES,
  type FeatureKey,
  type NounKey,
  type Vocabulary,
} from "@/modules/industry/types";

/** What Brutus works out, in order. Shown while it drafts: steps, never invented results. */
const THINKING = [
  "Reading your description",
  "Working out what you are",
  "Choosing the words you use",
  "Planning the journey people go through",
  "Sorting them into groups",
  "Deciding which features you need",
];

/** While Brutus drafts: the Brutus mark thinking and the step it is on. */
export function DraftingState() {
  const [i, setI] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setI((n) => Math.min(n + 1, THINKING.length - 1)), 1800);
    return () => clearInterval(t);
  }, []);
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="drafting"
      className="bg-main flex flex-col items-center gap-4 rounded-[22px] px-5 py-10 text-center"
    >
      <CompassMark motion="pulse" className="size-12" label="Brutus is thinking" />
      <p className="text-[17px] font-semibold">Brutus is setting up your workspace</p>
      <ol className="flex flex-col gap-1.5 text-left text-sm">
        {THINKING.map((line, n) => (
          <li
            key={line}
            className={cn(
              "flex items-center gap-2 transition-opacity duration-500",
              n > i && "opacity-0",
              n < i && "text-mute",
            )}
            aria-hidden={n > i}
          >
            {n < i ? (
              <Check aria-hidden className="size-3.5" />
            ) : (
              <span aria-hidden className="bg-signal size-1.5 rounded-full" />
            )}
            {line}
            {n === i ? "…" : ""}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** One word in the summary: a chip that opens its editor. */
function WordChip({
  noun,
  plural,
  words,
  open,
  onOpen,
  delay,
}: {
  noun: NounKey;
  plural?: boolean;
  words: Vocabulary;
  open: NounKey | null;
  onOpen: (n: NounKey | null) => void;
  delay: number;
}) {
  const active = open === noun;
  return (
    <button
      type="button"
      aria-expanded={active}
      aria-controls="word-editor"
      data-noun={noun}
      onClick={() => onOpen(active ? null : noun)}
      style={{ animationDelay: `${delay * 90}ms` }}
      className={cn(
        "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:fill-mode-both mx-0.5 inline-flex items-center gap-1 rounded-full px-2 py-0 align-baseline leading-[1.6] font-semibold transition-colors",
        active ? "bg-ink text-shell" : "bg-signal text-signal-fg hover:opacity-90",
      )}
    >
      {word(words, noun, { plural, lower: true })}
      <Pencil aria-hidden className="size-3 opacity-60" />
    </button>
  );
}

/**
 * What Brutus understood, as sentences in the organisation's words. Each highlighted word opens
 * its editor below; the full table is in "Edit all words".
 */
export function SummaryCard({
  words,
  onWords,
  stages,
  outcomes,
  groups,
  errors,
  source,
}: {
  words: Vocabulary;
  onWords: (v: Vocabulary) => void;
  stages: string[];
  /** The two end stages: the goal reached, and not reached. */
  outcomes: [string, string] | null;
  groups: string[];
  errors: Record<string, string>;
  source: "ai" | "template" | null;
}) {
  const [open, setOpen] = useState<NounKey | null>(null);
  const kindId = useId();
  const chip = (noun: NounKey, delay: number, plural = true) => (
    <WordChip
      noun={noun}
      plural={plural}
      words={words}
      open={open}
      onOpen={setOpen}
      delay={delay}
    />
  );
  const setNoun = (k: NounKey, form: "one" | "many", value: string) =>
    onWords({ ...words, nouns: { ...words.nouns, [k]: { ...words.nouns[k], [form]: value } } });

  return (
    <section
      aria-labelledby="summary-h"
      data-testid="summary"
      className="bg-main flex flex-col gap-4 rounded-[22px] p-5 md:p-6"
    >
      <p className="text-mute flex items-center gap-1.5 text-[13px] font-semibold">
        <CompassMark className="size-4" />
        {source === "ai" ? "What Brutus understood" : "A starting point from the closest template"}
      </p>
      <h2 id="summary-h" className="text-[22px] leading-snug font-bold tracking-tight">
        You&apos;re {withArticle(words.kind.trim() || "x").split(" ")[0]}{" "}
        <label htmlFor={kindId} className="sr-only">
          What you are
        </label>
        <input
          id={kindId}
          name="kind"
          value={words.kind}
          maxLength={40}
          size={Math.max(6, words.kind.length + 1)}
          onChange={(e) => onWords({ ...words, kind: e.target.value })}
          placeholder="what you are"
          aria-invalid={errors["profile.vocabulary.kind"] ? true : undefined}
          className="border-ink/20 focus:border-ink aria-invalid:border-danger max-w-full border-b-2 border-dashed bg-transparent outline-none"
        />
        .
      </h2>
      <p className="text-[16px] leading-[2] md:text-[17px]">
        New people get in touch as {chip("lead", 0)}. You work with {chip("account", 1)} and the{" "}
        {chip("contact", 2)} in them, moving each {chip("deal", 3, false)} through your{" "}
        {chip("pipeline", 4, false)}
        {stages.length > 0 && (
          <>
            : <span className="text-mute">{stages.join(" → ")}</span>
            {outcomes && (
              <span className="text-mute">
                , ending in {outcomes[0]} or {outcomes[1]}
              </span>
            )}
          </>
        )}
        . You offer {chip("product", 5)}, log {chip("engagement", 6)} and keep {chip("contract", 7)}
        . You sort everyone into {chip("sector", 8)}
        {groups.length > 0 && <span className="text-mute"> ({groups.join(", ")})</span>}.
      </p>
      {open && (
        <div
          id="word-editor"
          className="bg-card grid gap-3 rounded-2xl p-4 sm:grid-cols-2"
          data-testid="word-editor"
        >
          {(["one", "many"] as const).map((form) => {
            const err = errors[`profile.vocabulary.nouns.${open}.${form}`];
            return (
              <label key={form} className="flex flex-col gap-1 text-xs font-semibold">
                {form === "one" ? "One" : "Many"}
                <input
                  name={`${open}.${form}`}
                  value={words.nouns[open][form]}
                  maxLength={40}
                  autoFocus={form === "one"}
                  onChange={(e) => setNoun(open, form, e.target.value)}
                  aria-invalid={err ? true : undefined}
                  className="bg-soft focus:bg-card focus:border-ink aria-invalid:border-danger h-11 rounded-full border-[1.5px] border-transparent px-4 text-[15px] font-normal outline-none"
                />
                {err && <span className="text-danger font-normal">{err}</span>}
              </label>
            );
          })}
          <button
            type="button"
            onClick={() => setOpen(null)}
            className="text-mute justify-self-start text-sm font-semibold underline underline-offset-2 sm:col-span-2"
          >
            Done
          </button>
        </div>
      )}
      {errors["profile.vocabulary.kind"] && (
        <p className="text-danger text-xs">{errors["profile.vocabulary.kind"]}</p>
      )}
    </section>
  );
}

/** A small picture of the app in the organisation's words: its menu and its stages. */
export function AppPreview({
  words,
  disabled,
  stages,
}: {
  words: Vocabulary;
  disabled: FeatureKey[];
  stages: string[];
}) {
  const nav = localiseNav(primaryNav, words, disabled);
  const lead = nav.find((i) => i.href === "/leads")?.title ?? word(words, "lead", { plural: true });
  return (
    <figure
      aria-label="Preview of your workspace"
      data-testid="preview"
      className="border-bar2 bg-shell self-start overflow-hidden rounded-[22px] border text-[12px]"
    >
      <div className="flex min-h-[220px]">
        <ul className="bg-card flex w-[42%] max-w-[170px] flex-col gap-1 p-3">
          <li className="mb-2 flex items-center gap-1.5 font-bold">
            <CompassMark className="size-4" /> BalloCRM
          </li>
          {nav.map((item, i) => (
            <li
              key={item.href}
              className={cn(
                "truncate rounded-full px-2.5 py-1 transition-all duration-300",
                i === 2 ? "bg-signal text-signal-fg font-semibold" : "text-ink/80",
              )}
            >
              {item.title}
            </li>
          ))}
        </ul>
        <div className="flex min-w-0 flex-1 flex-col gap-2 p-3">
          <p className="truncate text-[15px] font-bold">{lead}</p>
          <ul className="flex flex-col gap-1.5">
            {stages.slice(0, 6).map((st, n) => (
              <li key={st} className="bg-card flex items-center gap-2 rounded-lg px-2 py-1.5">
                <span className="min-w-0 flex-1 truncate font-semibold">{st}</span>
                <span
                  aria-hidden
                  className="bg-soft h-2 rounded-full"
                  style={{ width: `${28 - n * 4}px` }}
                />
              </li>
            ))}
          </ul>
          <div className="bg-card mt-auto rounded-full px-3 py-1.5 font-semibold">
            + Add {word(words, "lead", { lower: true })}
          </div>
        </div>
      </div>
      <figcaption className="text-mute border-bar2 border-t px-3 py-1.5">
        Your menu and stages, live as you change them
      </figcaption>
    </figure>
  );
}

/** The features in plain words; what Brutus suggested switching off is marked. */
export function FeatureChoices({
  disabled,
  suggestedOff,
  onToggle,
}: {
  disabled: FeatureKey[];
  suggestedOff: FeatureKey[];
  onToggle: (f: FeatureKey) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-2" data-testid="features">
      <legend className="mb-1 text-[17px] font-bold">What you&apos;ll use</legend>
      <p className="text-mute mb-1 text-sm">
        Switched off means it leaves your menu. Nothing is deleted and you can switch it back on in
        Settings.
      </p>
      <div className="grid gap-2 sm:grid-cols-2">
        {FEATURE_KEYS.map((f) => {
          const on = !disabled.includes(f);
          return (
            <div
              key={f}
              className={cn(
                "flex items-start gap-3 rounded-2xl px-3.5 py-3 transition-colors",
                on ? "bg-main" : "bg-main/50",
              )}
            >
              <KitCheckbox id={`ob-feature-${f}`} checked={on} onChange={() => onToggle(f)} />
              <label htmlFor={`ob-feature-${f}`} className="min-w-0 cursor-pointer">
                <span className={cn("block text-sm font-semibold", !on && "text-mute")}>
                  {FEATURES[f].plain}
                </span>
                <span className="text-mute block text-xs">
                  {FEATURES[f].name}
                  {suggestedOff.includes(f) && " · Brutus suggests off"}
                </span>
              </label>
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}

const SERVES_OPTIONS = [
  { value: "ORGANISATIONS", label: "Organisations", hint: "Companies, institutions, other bodies" },
  { value: "PEOPLE", label: "People", hint: "Members, patients, students, clients" },
  { value: "BOTH", label: "Both", hint: "Some of each" },
] as const;

export type ServesValue = (typeof SERVES_OPTIONS)[number]["value"];

/** Who the organisation mainly works with (E21-01): decides whether people stand on their own. */
export function ServesChoice({
  value,
  onChange,
}: {
  value: ServesValue;
  onChange: (v: ServesValue) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-2" data-testid="serves">
      <legend className="mb-1 text-[17px] font-bold">Who you mainly serve</legend>
      <div className="grid gap-2 sm:grid-cols-3">
        {SERVES_OPTIONS.map((o) => (
          <label
            key={o.value}
            className={cn(
              "flex cursor-pointer flex-col rounded-2xl border-[1.5px] px-3.5 py-3 transition-colors",
              value === o.value ? "border-ink bg-main" : "bg-main/50 border-transparent",
            )}
          >
            <span className="flex items-center gap-2 text-sm font-semibold">
              <input
                type="radio"
                name="serves"
                value={o.value}
                checked={value === o.value}
                onChange={() => onChange(o.value)}
                className="accent-ink"
              />
              {o.label}
            </span>
            <span className="text-mute text-xs">{o.hint}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** What a deal counts (E21-02): money, or a count in the organisation's own word. */
export function GoalUnitChoice({
  value,
  onChange,
  errors = {},
  prefix = "goalUnit",
}: {
  value: GoalUnit | null;
  onChange: (v: GoalUnit | null) => void;
  errors?: Record<string, string>;
  /** Where refusals for these fields are keyed. */
  prefix?: string;
}) {
  const counts = value !== null;
  const words = value ?? { one: "", many: "" };
  return (
    <fieldset className="flex flex-col gap-2" data-testid="goal-unit">
      <legend className="mb-1 text-[17px] font-bold">What your goals count</legend>
      <div className="grid gap-2 sm:grid-cols-2">
        {[
          { on: false, label: "Money", hint: "Sales, fees or donations, in your currency" },
          { on: true, label: "Something else", hint: "Members, enrolments, players, visits" },
        ].map((o) => (
          <label
            key={o.label}
            className={cn(
              "flex cursor-pointer flex-col rounded-2xl border-[1.5px] px-3.5 py-3 transition-colors",
              counts === o.on ? "border-ink bg-main" : "bg-main/50 border-transparent",
            )}
          >
            <span className="flex items-center gap-2 text-sm font-semibold">
              <input
                type="radio"
                name="goal-kind"
                checked={counts === o.on}
                onChange={() => onChange(o.on ? { one: "Member", many: "Members" } : null)}
                className="accent-ink"
              />
              {o.label}
            </span>
            <span className="text-mute text-xs">{o.hint}</span>
          </label>
        ))}
      </div>
      {counts && (
        <div className="grid gap-2 sm:grid-cols-2">
          {(["one", "many"] as const).map((form) => {
            const err = errors[`${prefix}.${form}`];
            return (
              <label key={form} className="flex flex-col gap-1 text-xs font-semibold">
                {form === "one" ? "One (for example Member)" : "Many (for example Members)"}
                <input
                  name={`goalUnit.${form}`}
                  value={words[form]}
                  maxLength={30}
                  onChange={(e) => onChange({ ...words, [form]: e.target.value })}
                  aria-invalid={err ? true : undefined}
                  className="bg-soft focus:bg-card focus:border-ink aria-invalid:border-danger h-11 rounded-full border-[1.5px] border-transparent px-4 text-[15px] font-normal outline-none"
                />
                {err && <span className="text-danger font-normal">{err}</span>}
              </label>
            );
          })}
        </div>
      )}
    </fieldset>
  );
}
