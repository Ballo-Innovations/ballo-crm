"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Monitor, Plus, Smartphone, Trash2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { mergeTemplate } from "@/modules/templates/service";
import {
  DESIGN_BLOCK_TYPES,
  type DesignBlock,
  type DesignBlockType,
  type TemplateRow,
  type WaButton,
} from "@/modules/templates/types";

const FIELD =
  "bg-soft focus:bg-card focus:border-ink rounded-[14px] border-[1.5px] border-transparent px-3 py-2 text-sm outline-none";

const BLOCK_LABEL: Record<DesignBlockType, string> = {
  heading: "Heading",
  text: "Text",
  button: "Button",
  image: "Image",
  divider: "Divider",
  signature: "Signature",
};

/** Example values, so a preview reads like a real message. */
export const EXAMPLE_CONTEXT = {
  contactFirstName: "Ruth",
  company: "Kafue Foods",
  ownerName: "Natasha Mwanza",
  senderName: "Natasha Mwanza",
  product: "Managed Wi-Fi",
  dealAmount: 12_000_000,
  meetingLink: "https://example.com/book",
  dealName: "Head office fibre",
  renewalDate: "30 Jan 2027",
};
const example = (text: string) => mergeTemplate(text, EXAMPLE_CONTEXT).text;

/**
 * The email body the blocks make, as plain text: what is sent (the email channel sends text).
 * A button becomes its label and link; an image its link; a divider a blank line.
 */
export function designToText(blocks: DesignBlock[]): string {
  return blocks
    .map((b) => {
      switch (b.type) {
        case "heading":
          return (b.text ?? "").toUpperCase();
        case "text":
        case "signature":
          return b.text ?? "";
        case "button":
          return `${b.text ?? "Open"}: ${b.url ?? ""}`.trim();
        case "image":
          return b.url ?? "";
        case "divider":
          return "";
      }
    })
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export const STARTER_DESIGN: DesignBlock[] = [
  { type: "heading", text: "Hello {{contact_first_name}}" },
  { type: "text", text: "Write your message here." },
  { type: "button", text: "Book a time", url: "{{meeting_link}}" },
  { type: "signature", text: "Kind regards,\n{{sender_name}}" },
];

/** The email designer: blocks to add, edit, move and remove. */
export function EmailDesigner({
  blocks,
  onChange,
}: {
  blocks: DesignBlock[];
  onChange: (b: DesignBlock[]) => void;
}) {
  const set = (i: number, patch: Partial<DesignBlock>) =>
    onChange(blocks.map((b, j) => (j === i ? { ...b, ...patch } : b)));
  const move = (i: number, d: -1 | 1) => {
    const next = [...blocks];
    const [b] = next.splice(i, 1);
    next.splice(i + d, 0, b!);
    onChange(next);
  };
  return (
    <div className="flex flex-col gap-2">
      <ol aria-label="Email blocks" className="flex flex-col gap-2">
        {blocks.map((b, i) => (
          <li key={i} className="bg-soft flex flex-col gap-1.5 rounded-2xl p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">{BLOCK_LABEL[b.type]}</span>
              <span className="flex gap-1">
                <button
                  type="button"
                  aria-label="Move up"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                  className="text-mute hover:text-ink disabled:opacity-30"
                >
                  <ArrowUp className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label="Move down"
                  disabled={i === blocks.length - 1}
                  onClick={() => move(i, 1)}
                  className="text-mute hover:text-ink disabled:opacity-30"
                >
                  <ArrowDown className="size-4" />
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${BLOCK_LABEL[b.type]}`}
                  onClick={() => onChange(blocks.filter((_, j) => j !== i))}
                  className="text-mute hover:text-ink"
                >
                  <Trash2 className="size-4" />
                </button>
              </span>
            </div>
            {(b.type === "heading" || b.type === "button") && (
              <input
                aria-label={`${BLOCK_LABEL[b.type]} text`}
                value={b.text ?? ""}
                onChange={(e) => set(i, { text: e.target.value })}
                className={FIELD}
              />
            )}
            {(b.type === "text" || b.type === "signature") && (
              <textarea
                aria-label={`${BLOCK_LABEL[b.type]} text`}
                rows={3}
                value={b.text ?? ""}
                onChange={(e) => set(i, { text: e.target.value })}
                className={cn(FIELD, "resize-y")}
              />
            )}
            {(b.type === "button" || b.type === "image") && (
              <input
                aria-label={`${BLOCK_LABEL[b.type]} link`}
                placeholder="https://… or {{meeting_link}}"
                value={b.url ?? ""}
                onChange={(e) => set(i, { url: e.target.value })}
                className={FIELD}
              />
            )}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap gap-1.5" aria-label="Add a block">
        {DESIGN_BLOCK_TYPES.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() =>
              onChange([...blocks, { type: t, text: t === "divider" ? undefined : "" }])
            }
            className="border-line hover:border-ink bg-card inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold"
          >
            <Plus aria-hidden className="size-3" />
            {BLOCK_LABEL[t]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** How the email looks, on a desktop or a phone, with example values. */
export function EmailPreview({
  subject,
  blocks,
  body,
}: {
  subject: string;
  blocks: DesignBlock[] | null;
  body: string;
}) {
  const [phone, setPhone] = useState(false);
  return (
    <section aria-label="Email preview" className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <span className="text-[13px] font-semibold">Preview</span>
        <div role="radiogroup" aria-label="Preview size" className="flex gap-1">
          {[
            [false, Monitor, "Desktop"],
            [true, Smartphone, "Phone"],
          ].map(([v, Icon, label]) => {
            const I = Icon as typeof Monitor;
            return (
              <button
                key={String(label)}
                type="button"
                role="radio"
                aria-checked={phone === v}
                aria-label={String(label)}
                onClick={() => setPhone(v as boolean)}
                className={cn(
                  "rounded-full p-1.5",
                  phone === v ? "bg-ink text-shell" : "text-mute hover:text-ink",
                )}
              >
                <I className="size-4" />
              </button>
            );
          })}
        </div>
      </div>
      <div
        className={cn(
          "border-line mx-auto w-full overflow-hidden rounded-2xl border bg-white text-black",
          phone ? "max-w-[360px]" : "max-w-full",
        )}
      >
        <div className="border-b border-black/10 px-4 py-2 text-xs">
          <span className="text-black/50">Subject: </span>
          <strong>{example(subject) || "(no subject)"}</strong>
        </div>
        <div className="flex flex-col gap-3 px-5 py-4 text-sm leading-relaxed">
          {blocks && blocks.length ? (
            blocks.map((b, i) =>
              b.type === "heading" ? (
                <h3 key={i} className="text-lg font-bold">
                  {example(b.text ?? "")}
                </h3>
              ) : b.type === "button" ? (
                <span
                  key={i}
                  className="w-fit rounded-full bg-black px-4 py-2 text-sm font-semibold text-white"
                >
                  {example(b.text ?? "Open")}
                </span>
              ) : b.type === "image" ? (
                <span
                  key={i}
                  className="block rounded-lg bg-black/5 px-3 py-6 text-center text-xs text-black/50"
                >
                  Image: {b.url || "no link yet"}
                </span>
              ) : b.type === "divider" ? (
                <hr key={i} className="border-black/10" />
              ) : (
                <p
                  key={i}
                  className={cn("whitespace-pre-wrap", b.type === "signature" && "text-black/70")}
                >
                  {example(b.text ?? "")}
                </p>
              ),
            )
          ) : (
            <p className="whitespace-pre-wrap">{example(body)}</p>
          )}
        </div>
      </div>
    </section>
  );
}

/** Header, footer, buttons and category: the parts Meta reviews besides the message. */
export function WhatsAppParts({
  header,
  footer,
  buttons,
  category,
  onHeader,
  onFooter,
  onButtons,
  onCategory,
}: {
  header: string;
  footer: string;
  buttons: WaButton[];
  category: string;
  onHeader: (v: string) => void;
  onFooter: (v: string) => void;
  onButtons: (v: WaButton[]) => void;
  onCategory: (v: string) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-2 pt-3">
      <legend className="pl-2 text-[13px] font-semibold">WhatsApp template parts</legend>
      <label className="flex flex-col gap-1 text-xs font-semibold">
        Category
        <select value={category} onChange={(e) => onCategory(e.target.value)} className={FIELD}>
          <option value="">Pick one…</option>
          <option value="UTILITY">Utility: about a service they have (renewals, updates)</option>
          <option value="MARKETING">Marketing: offers, invitations, win-back</option>
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs font-semibold">
        Header (optional, up to 60 characters)
        <input
          value={header}
          maxLength={60}
          onChange={(e) => onHeader(e.target.value)}
          className={FIELD}
        />
      </label>
      <label className="flex flex-col gap-1 text-xs font-semibold">
        Footer (optional, no fields)
        <input
          value={footer}
          maxLength={60}
          onChange={(e) => onFooter(e.target.value)}
          placeholder="Reply STOP to opt out"
          className={FIELD}
        />
      </label>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold">Buttons (up to three)</span>
        {buttons.map((b, i) => {
          const set = (patch: Partial<WaButton>) =>
            onButtons(buttons.map((x, j) => (j === i ? { ...x, ...patch } : x)));
          return (
            <div key={i} className="flex flex-wrap items-center gap-1.5">
              <select
                aria-label={`Button ${i + 1} kind`}
                value={b.type}
                onChange={(e) => set({ type: e.target.value as WaButton["type"] })}
                className={cn(FIELD, "w-36")}
              >
                <option value="QUICK_REPLY">Quick reply</option>
                <option value="URL">Link</option>
              </select>
              <input
                aria-label={`Button ${i + 1} text`}
                value={b.text}
                maxLength={25}
                onChange={(e) => set({ text: e.target.value })}
                placeholder="Button text"
                className={cn(FIELD, "min-w-28 flex-1")}
              />
              {b.type === "URL" && (
                <input
                  aria-label={`Button ${i + 1} link`}
                  value={b.url ?? ""}
                  onChange={(e) => set({ url: e.target.value })}
                  placeholder="https://…"
                  className={cn(FIELD, "min-w-40 flex-1")}
                />
              )}
              <button
                type="button"
                aria-label={`Remove button ${i + 1}`}
                onClick={() => onButtons(buttons.filter((_, j) => j !== i))}
                className="text-mute hover:text-ink"
              >
                <Trash2 className="size-4" />
              </button>
            </div>
          );
        })}
        {buttons.length < 3 && (
          <button
            type="button"
            onClick={() => onButtons([...buttons, { type: "QUICK_REPLY", text: "" }])}
            className="border-line hover:border-ink bg-card inline-flex w-fit items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-semibold"
          >
            <Plus aria-hidden className="size-3" /> Add a button
          </button>
        )}
      </div>
    </fieldset>
  );
}

/** The message as a WhatsApp bubble, with example values. */
export function WhatsAppPreview({
  header,
  body,
  footer,
  buttons,
}: {
  header: string;
  body: string;
  footer: string;
  buttons: WaButton[];
}) {
  return (
    <section aria-label="WhatsApp preview" className="flex flex-col gap-2">
      <span className="text-[13px] font-semibold">Preview</span>
      <div className="rounded-2xl bg-[#e5ddd5] p-3">
        <div className="max-w-[300px] rounded-xl rounded-tl-none bg-white p-2.5 text-[13px] text-black shadow-sm">
          {header && <p className="mb-1 font-bold">{example(header)}</p>}
          <p className="whitespace-pre-wrap">{example(body) || "Your message"}</p>
          {footer && <p className="mt-1 text-xs text-black/50">{footer}</p>}
        </div>
        {buttons.map((b, i) => (
          <div
            key={i}
            className="mt-1 max-w-[300px] rounded-xl bg-white py-1.5 text-center text-[13px] font-semibold text-[#027eb5]"
          >
            {b.text || "Button"}
          </div>
        ))}
      </div>
    </section>
  );
}

/** A read-only look at a template, for reps. */
export function TemplatePreview({ template: t }: { template: TemplateRow }) {
  return (
    <div className="flex flex-col gap-3">
      {t.channel === "EMAIL" ? (
        <EmailPreview subject={t.subject ?? ""} blocks={t.design} body={t.body} />
      ) : t.channel === "WHATSAPP" ? (
        <WhatsAppPreview
          header={t.waHeader ?? ""}
          body={t.body}
          footer={t.waFooter ?? ""}
          buttons={t.waButtons ?? []}
        />
      ) : (
        <p className="bg-soft rounded-2xl p-3 text-sm whitespace-pre-wrap">{example(t.body)}</p>
      )}
      <p className="text-mute text-xs">
        Use it from New message on the Messages tab: pick it under Use a saved template. Fields are
        filled in for each person.
      </p>
    </div>
  );
}
