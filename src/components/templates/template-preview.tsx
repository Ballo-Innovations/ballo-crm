"use client";

import { ArrowUpRight, CheckCircle2, ChevronDown, Info, Reply, User } from "lucide-react";

import { useWord } from "@/components/industry/industry-provider";
import { cn } from "@/lib/utils";
import { FONTS, type EmailStyle } from "@/modules/studio/service";
import {
  designText,
  fillText,
  missingFields,
  smsSize,
  textParts,
  type EmailBlock,
  type EmailDesign,
  type FieldLabels,
  type MergeContext,
} from "@/modules/templates/service";
import type { PreviewPerson } from "@/modules/templates/types";

import { FieldChip, FilledText } from "./field-text";
import { CHANNEL_ICON } from "./channel-icon";
import type { TemplateWords } from "./template-words";

export type PreviewMode = "filled" | "fields";

/** What the preview needs of a template or of the draft being written. */
export type PreviewSource = {
  channel: "SMS" | "EMAIL" | "WHATSAPP";
  subject: string | null;
  body: string;
  design: EmailDesign | null;
  waHeader: string | null;
  waFooter: string | null;
  waButtons: readonly { type: "QUICK_REPLY" | "URL"; text: string }[] | null;
};

/** The words of a message the preview reads: a designed email's are its blocks'. */
export function previewBody(t: PreviewSource): string {
  return t.channel === "EMAIL" && t.design ? designText(t.design) : t.body;
}

const empty = (s: string | null | undefined) => !s || !s.trim();

/** The message as it arrives: an SMS or WhatsApp bubble, or an email with its header. */
export function MessagePreview({
  t,
  person,
  labels,
  mode,
}: {
  t: PreviewSource;
  person: PreviewPerson;
  labels: FieldLabels;
  mode: PreviewMode;
}) {
  const Icon = CHANNEL_ICON[t.channel];
  const fill = (text: string) => (
    <FilledText text={text} values={person.values} labels={labels} mode={mode} />
  );
  const noWords = <span className="text-mute italic">Your message</span>;
  const to = person.phone ?? person.name;

  if (t.channel === "EMAIL") {
    return (
      <div className="bg-soft rounded-[20px] p-3">
        <div className="bg-card overflow-hidden rounded-[14px]">
          <dl className="border-line grid grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-0.5 border-b px-3.5 py-2.5 text-xs">
            <dt className="text-mute">From</dt>
            <dd className="break-words">{person.values.senderName ?? "You"}</dd>
            <dt className="text-mute">To</dt>
            <dd className="break-words">{person.name}</dd>
            <dt className="text-mute">Subject</dt>
            <dd className="font-bold break-words">
              {empty(t.subject) ? (
                <span className="text-mute font-normal italic">No subject yet</span>
              ) : (
                fill(t.subject ?? "")
              )}
            </dd>
          </dl>
          {t.design ? (
            <DesignedEmail
              design={t.design}
              text={(s) => fill(s)}
              className="rounded-none"
            />
          ) : (
            <div className="px-3.5 pt-3 pb-3.5 text-sm leading-relaxed break-words whitespace-pre-wrap">
              {empty(t.body) ? noWords : fill(t.body)}
            </div>
          )}
        </div>
      </div>
    );
  }

  const wa = t.channel === "WHATSAPP";
  return (
    <div className="bg-soft rounded-[20px] p-3">
      <p className="text-mute mx-0.5 mb-2 flex items-center gap-1.5 text-xs">
        <Icon aria-hidden className="size-3.5" />
        <span className="truncate">
          {wa ? "WhatsApp" : "SMS"} to {to}
        </span>
      </p>
      <div className="bg-card w-fit max-w-[94%] rounded-[4px_16px_16px_16px] px-3 pt-2 pb-1.5 text-sm leading-normal break-words whitespace-pre-wrap shadow-[0_1px_1px_rgb(0_0_0/0.06)]">
        {wa && !empty(t.waHeader) && <div className="mb-1 font-bold">{fill(t.waHeader ?? "")}</div>}
        <div>{empty(t.body) ? noWords : fill(t.body)}</div>
        {wa && !empty(t.waFooter) && <div className="text-mute mt-1.5 text-xs">{t.waFooter}</div>}
      </div>
      {wa &&
        (t.waButtons ?? []).map((b, i) => (
          <div
            key={i}
            className="bg-card mt-1 flex min-h-[34px] max-w-[94%] items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold shadow-[0_1px_1px_rgb(0_0_0/0.06)]"
          >
            {b.type === "URL" ? (
              <ArrowUpRight aria-hidden className="size-3.5" />
            ) : (
              <Reply aria-hidden className="size-3.5" />
            )}
            {b.text.trim() || "Button"}
          </div>
        ))}
    </div>
  );
}

/** Notes under the preview: SMS parts, and the fields this person's record has no value for. */
export function PreviewNotes({
  t,
  person,
  labels,
}: {
  t: PreviewSource;
  person: PreviewPerson;
  labels: FieldLabels;
}) {
  const first = person.values.contactFirstName?.trim() || person.name.split(" ")[0] || "They";
  const body = previewBody(t);
  const texts = [t.subject, body, t.channel === "WHATSAPP" ? t.waHeader : null];
  const missing = missingFields(texts, person.values);
  const usesFields = texts.some((s) => s && textParts(s).some((p) => p.kind === "field"));
  const size = t.channel === "SMS" && !empty(body) ? smsSize(fillText(body, person.values)) : null;
  const names = missing.map((k) => labels[k].toLowerCase());
  return (
    <div className="text-mute mx-0.5 mt-2.5 flex flex-col gap-1.5 text-xs leading-snug">
      {size && (
        <p className="flex items-start gap-2">
          <CHANNEL_ICON.SMS aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {size.characters} characters, {size.segments} SMS{" "}
            {size.segments === 1 ? "part" : "parts"} with {first}&apos;s details
            {size.unicode ? " (a special character makes parts shorter)" : ""}.
          </span>
        </p>
      )}
      {missing.length > 0 ? (
        <p className="flex items-start gap-2">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>
            <b className="text-ink font-semibold">
              {first}&apos;s record has no {listOf(names)}.
            </b>{" "}
            The rep fills {missing.length === 1 ? "it" : "them"} in before the message can go.
          </span>
        </p>
      ) : (
        usesFields && (
          <p className="flex items-start gap-2">
            <CheckCircle2 aria-hidden className="mt-0.5 size-3.5 shrink-0" />
            <span>Every field fills in for {first}.</span>
          </p>
        )
      )}
    </div>
  );
}

function listOf(words: string[]): string {
  if (words.length < 2) return words[0] ?? "";
  return `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
}

/** "Preview as" a real record, and Filled in or Fields. */
export function PreviewControls({
  people,
  personKey,
  onPerson,
  mode,
  onMode,
  words,
}: {
  people: readonly PreviewPerson[];
  personKey: string;
  onPerson: (key: string) => void;
  mode: PreviewMode;
  onMode: (m: PreviewMode) => void;
  words: TemplateWords;
}) {
  const w = useWord();
  const about = (p: PreviewPerson) => {
    const at = p.company ? ` · ${p.company}` : "";
    if (p.kind === "lead") return `${w("lead")}${at}`;
    if (p.kind === "opportunity") {
      const stage = words.stageName(p.stageKey);
      return `${w("deal")}${stage ? ` at ${stage}` : ""}${at}`;
    }
    if (p.kind === "contact") return `${w("contact")}${at}`;
    return "Example";
  };
  return (
    <div className="mb-2.5 flex flex-wrap items-center gap-2">
      <label className="bg-soft focus-within:ring-ink relative inline-flex h-[34px] max-w-full min-w-0 items-center gap-1.5 rounded-full pr-2 pl-3 text-xs font-semibold focus-within:ring-2">
        <User aria-hidden className="size-3.5 shrink-0" />
        <span className="sr-only">Preview as</span>
        <select
          value={personKey}
          onChange={(e) => onPerson(e.target.value)}
          aria-label="Preview as"
          className="max-w-[240px] min-w-0 cursor-pointer appearance-none truncate border-0 bg-transparent pr-5 font-semibold outline-none"
        >
          {people.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}, {about(p)}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute right-2.5 size-3.5" />
      </label>
      <div role="group" aria-label="Show the message" className="bg-soft flex rounded-full p-1">
        {(
          [
            ["filled", "Filled in"],
            ["fields", "Fields"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={mode === k}
            onClick={() => onMode(k)}
            className={cn(
              "h-[26px] rounded-full px-3 text-xs font-semibold transition-colors",
              mode === k ? "bg-ink text-shell" : "hover:bg-card",
            )}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------- A designed email, drawn as the email will look ----------

const SAFE_URL = /^https?:\/\//i;

/**
 * A designed email in its own colours and font. `text` draws a text with its fields (chips, or
 * filled in). Links are not followed here; images load only from an http(s) address.
 */
export function DesignedEmail({
  design,
  text,
  block: wrap,
  className,
}: {
  design: EmailDesign;
  text: (s: string) => React.ReactNode;
  /** Wraps each block (the designer adds selection and its toolbar). */
  block?: (b: EmailBlock, index: number, content: React.ReactNode) => React.ReactNode;
  className?: string;
}) {
  const s = design.style;
  return (
    <div className={cn("p-3 md:p-5", className)} style={{ background: s.backdrop }}>
      <div
        className="mx-auto max-w-[600px] rounded-2xl px-5 py-6 md:px-7"
        style={{ background: s.canvas, color: s.text, fontFamily: FONTS[s.font] }}
      >
        {design.blocks.map((b, i) => {
          const content = <EmailBlockView block={b} style={s} text={text} />;
          return wrap ? wrap(b, i, content) : <div key={b.id}>{content}</div>;
        })}
      </div>
    </div>
  );
}

function EmailBlockView({
  block: b,
  style: s,
  text,
}: {
  block: EmailBlock;
  style: EmailStyle;
  text: (s: string) => React.ReactNode;
}) {
  const align = b.align ?? "left";
  switch (b.type) {
    case "heading": {
      const size = b.level === 3 ? 18 : b.level === 2 ? 22 : 28;
      return (
        <div
          className="mb-3 font-bold break-words whitespace-pre-wrap"
          style={{ fontSize: size, lineHeight: 1.25, textAlign: align }}
        >
          {text(b.text ?? "")}
        </div>
      );
    }
    case "text":
      return (
        <div
          className="mb-3.5 break-words whitespace-pre-wrap"
          style={{ fontSize: 15, lineHeight: 1.6, textAlign: align }}
        >
          {text(b.text ?? "")}
        </div>
      );
    case "button":
      return (
        <div className="mt-2 mb-[18px]" style={{ textAlign: align }}>
          <span
            className="inline-block rounded-full px-[22px] py-3 text-sm font-semibold"
            style={{ background: b.color ?? s.accent, color: "#ffffff" }}
          >
            {text(b.text ?? "")}
          </span>
        </div>
      );
    case "image":
      return b.src && SAFE_URL.test(b.src) ? (
        <div className="mb-3.5" style={{ textAlign: align }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- the writer's own image, any address */}
          <img src={b.src} alt={b.text ?? ""} className="inline-block max-w-full rounded-xl" />
        </div>
      ) : (
        <div className="mb-3.5 rounded-xl bg-[#ecece6] py-10 text-center text-xs text-[#777]">
          {b.text || "Image"}
        </div>
      );
    case "divider":
      return <hr className="my-[18px] border-0 border-t border-[#e3e3dc]" />;
    case "spacer":
      return <div style={{ height: b.height ?? 24 }} />;
    case "columns":
      return (
        <div className="mb-3.5 grid grid-cols-2 gap-4 text-sm leading-normal">
          <div className="break-words whitespace-pre-wrap">{text(b.left ?? "")}</div>
          <div className="break-words whitespace-pre-wrap">{text(b.right ?? "")}</div>
        </div>
      );
    case "social": {
      const names = (b.text ?? "")
        .split(",")
        .map((x) => x.trim())
        .filter(Boolean);
      return (
        <div className="mt-2 mb-3.5" style={{ textAlign: align }}>
          {names.map((n) => (
            <span
              key={n}
              className="mx-1 inline-block rounded-full border border-[#d8d8d0] px-3 py-1.5 text-xs"
            >
              {n}
            </span>
          ))}
        </div>
      );
    }
  }
}
