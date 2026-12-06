"use client";

// Smart forms (E5-10 to E5-14): Fill with Brutus, the "filled" note with Undo, suggestion chips
// and the notes shown before saving. The forms stay uncontrolled; these helpers set field values
// the way typing would, so the forms' own change handlers run.

import Link from "next/link";
import { useId, useRef, useState, useTransition } from "react";
import { Lightbulb, Sparkles, Undo2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { cn } from "@/lib/utils";
import { fillFormAction } from "@/modules/assist/actions";
import type { AssistForm, FormCheck } from "@/modules/assist/types";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function fieldOf(form: HTMLFormElement | null, name: string): Field | null {
  const el = form?.elements.namedItem(name);
  return el instanceof HTMLInputElement ||
    el instanceof HTMLSelectElement ||
    el instanceof HTMLTextAreaElement
    ? el
    : null;
}

/** Sets a field as typing would: React's change handlers see it. False if it did not take. */
export function setFieldValue(el: Field, value: string): boolean {
  const proto = Object.getPrototypeOf(el) as object;
  const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return el.value === value;
}

/** The named fields' current values. */
export function readFields(
  form: HTMLFormElement | null,
  names: readonly string[],
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of names) {
    const el = fieldOf(form, name);
    if (el) out[name] = el.value;
  }
  return out;
}

export type FillSource = "brutus" | "rules" | "proposal";
type Filled = { keys: string[]; source: FillSource; previous: Record<string, string> };

/** Fills fields and remembers what they held, for Undo. */
export function useFill(form: React.RefObject<HTMLFormElement | null>, names: readonly string[]) {
  const [filled, setFilled] = useState<Filled | null>(null);

  function apply(values: Record<string, string>, source: FillSource): string[] {
    const previous: Record<string, string> = {};
    const keys: string[] = [];
    for (const name of names) {
      const value = values[name];
      const el = fieldOf(form.current, name);
      if (value === undefined || !el || el.value === value) continue;
      const before = el.value;
      if (setFieldValue(el, value)) {
        previous[name] = before;
        keys.push(name);
      } else {
        // A select without that option (an account the user cannot pick): leave it as it was.
        setFieldValue(el, before);
      }
    }
    setFilled(keys.length ? { keys, source, previous } : null);
    return keys;
  }

  function undo() {
    if (!filled) return;
    for (const [name, value] of Object.entries(filled.previous)) {
      const el = fieldOf(form.current, name);
      if (el) setFieldValue(el, value);
    }
    setFilled(null);
  }

  return { filled, apply, undo, dismiss: () => setFilled(null) };
}

function list(labels: string[]): string {
  if (labels.length <= 1) return labels[0] ?? "";
  return `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

const FILLED_BY: Record<FillSource, string> = {
  brutus: "Brutus filled",
  rules: "Filled from your text:",
  proposal: "Filled from Brutus's suggestion:",
};

/** "Brutus filled Account, Amount and Close date." with Undo. */
export function FilledNote({
  filled,
  labels,
  onUndo,
}: {
  filled: Filled | null;
  labels: Record<string, string>;
  onUndo: () => void;
}) {
  if (!filled) return null;
  return (
    <div
      role="status"
      data-testid="filled-note"
      className="bg-soft flex items-start justify-between gap-3 rounded-2xl px-3.5 py-2.5 text-[13px]"
    >
      <p>
        {FILLED_BY[filled.source]} {list(filled.keys.map((k) => labels[k] ?? k))}. Check them before
        you save.
      </p>
      <button
        type="button"
        onClick={onUndo}
        className="hover:bg-line focus-visible:ring-ink -my-1 inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 font-semibold outline-none focus-visible:ring-2"
      >
        <Undo2 aria-hidden className="size-3.5" />
        Undo
      </button>
    </div>
  );
}

const HINT: Record<AssistForm, string> = {
  deal: "Paste notes or an email, for example: Kafue Mining want cloud hosting, about K250k, closing end of March.",
  lead: "Paste an email signature, a business card or notes about the lead.",
};

/** The "Fill with Brutus" button and the box to paste into. Nothing is saved here. */
export function FillWithBrutus({
  form,
  onFill,
}: {
  form: AssistForm;
  onFill: (values: Record<string, string>, source: "brutus" | "rules") => void;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [pending, start] = useTransition();
  const box = useRef<HTMLTextAreaElement>(null);
  const id = useId();

  function fill() {
    if (text.trim().length < 3) {
      box.current?.focus();
      notify.info("Paste some text to fill from.");
      return;
    }
    start(async () => {
      const res = await fillFormAction({ form, text });
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      if (Object.keys(res.data.values).length === 0) {
        notify.info("Nothing in that text fits this form.");
        return;
      }
      onFill(res.data.values, res.data.source);
      setText("");
      setOpen(false);
    });
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          requestAnimationFrame(() => box.current?.focus());
        }}
        aria-expanded={false}
        aria-controls={`${id}-panel`}
        className="ring-line hover:bg-soft focus-visible:ring-ink inline-flex w-fit items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-semibold ring-1 outline-none ring-inset focus-visible:ring-2"
      >
        <Sparkles aria-hidden className="size-3.5" />
        Fill with Brutus
      </button>
    );
  }
  return (
    <div
      id={`${id}-panel`}
      className="bg-soft flex flex-col gap-2 rounded-2xl p-3"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <label htmlFor={`${id}-text`} className="text-[13px] font-semibold">
        Fill with Brutus
      </label>
      <p id={`${id}-hint`} className="text-mute text-xs">
        {HINT[form]} Nothing is saved until you tap Save.
      </p>
      <textarea
        ref={box}
        id={`${id}-text`}
        aria-describedby={`${id}-hint`}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            fill();
          }
        }}
        rows={4}
        maxLength={4000}
        className="bg-card focus:border-ink rounded-2xl border-[1.5px] border-transparent px-3.5 py-2.5 text-[15px] outline-none"
      />
      <div className="flex gap-2">
        <button
          type="button"
          onClick={fill}
          disabled={pending}
          aria-busy={pending}
          className="bg-signal text-signal-fg focus-visible:ring-ink inline-flex items-center gap-1.5 rounded-full px-4 py-1.5 text-[13px] font-semibold outline-none focus-visible:ring-2 disabled:opacity-60"
        >
          <Sparkles aria-hidden className="size-3.5" />
          {pending ? "Reading…" : "Fill"}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          disabled={pending}
          className="ring-line hover:bg-card focus-visible:ring-ink rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1 outline-none ring-inset focus-visible:ring-2 disabled:opacity-60"
        >
          Close
        </button>
      </div>
    </div>
  );
}

/** A one-tap suggestion under a field. */
export function SuggestionChip({
  children,
  onPick,
  label,
}: {
  children: React.ReactNode;
  onPick: () => void;
  /** The accessible name, when the visible text is short. */
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={label}
      className="bg-soft hover:bg-line focus-visible:ring-ink rounded-full px-3 py-1 text-xs font-semibold outline-none focus-visible:ring-2"
    >
      {children}
    </button>
  );
}

/** A row of suggestions with a short lead-in, for example "Suggested:". */
export function Suggestions({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div
      className="flex flex-wrap items-center gap-1.5 pt-1.5 pl-[18px]"
      role="group"
      aria-label={title}
    >
      <span className="text-mute text-xs">{title}</span>
      {children}
    </div>
  );
}

/** "Before you save": notes from the rules. They never block saving. */
export function FormChecks({ checks }: { checks: FormCheck[] }) {
  return (
    <div aria-live="polite" className={cn(checks.length === 0 && "sr-only")}>
      {checks.length > 0 && (
        <div
          data-testid="form-checks"
          className="ring-line mt-3 rounded-2xl px-3.5 py-3 ring-1 ring-inset"
        >
          <p className="text-mute flex items-center gap-1.5 text-xs font-semibold tracking-wide uppercase">
            <Lightbulb aria-hidden className="size-3.5" />
            Before you save
          </p>
          <ul className="mt-1.5 flex flex-col gap-1 text-[13px]">
            {checks.map((c) => (
              <li key={c.key}>
                {c.text}
                {c.href && (
                  <>
                    {" "}
                    <Link href={c.href} className="font-semibold underline underline-offset-2">
                      Open it
                    </Link>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
