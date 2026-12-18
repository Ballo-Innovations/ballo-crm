"use client";

import { useRef, useState } from "react";
import { CheckCircle2, ChevronDown, Info, Plus, Sparkles, Trash2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { FieldEditor, type FieldEditorHandle } from "@/app/(app)/messages/field-editor";
import { cn } from "@/lib/utils";
import { draftMessageAction } from "@/modules/campaigns/actions";
import {
  MERGE_FIELDS,
  designFromText,
  designText,
  fillText,
  metaWordsChanged,
  smsSize,
  starterDesign,
  type DraftErrors,
  type EmailDesign,
  type TemplateDraft,
} from "@/modules/templates/service";
import { CHANNEL_LABEL, type LibraryTemplate, type PreviewPerson } from "@/modules/templates/types";
import { waProblems } from "@/modules/templates/whatsapp";

import { CHANNEL_ICON } from "./channel-icon";
import { EmailDesigner } from "./email-designer";
import {
  MessagePreview,
  PreviewControls,
  PreviewNotes,
  type PreviewMode,
  type PreviewSource,
} from "./template-preview";
import type { TemplateWords } from "./template-words";

const CHANNELS = ["SMS", "EMAIL", "WHATSAPP"] as const;
const LANGUAGES = [
  ["en", "English"],
  ["bem", "Bemba"],
  ["nya", "Nyanja"],
] as const;
const CATEGORIES = [
  ["", "Pick a category"],
  ["UTILITY", "Utility: about a service they have"],
  ["MARKETING", "Marketing: offers, invitations, follow-ups"],
] as const;

const field =
  "bg-soft focus-visible:border-ink focus-visible:bg-card h-[50px] w-full rounded-full border-[1.5px] border-transparent px-[18px] text-sm outline-none";
const label = "mb-1.5 ml-2 block text-sm font-semibold";
const hint = "mt-1.5 ml-2 text-xs leading-snug text-mute";
const errorText = "mt-1.5 ml-2 text-xs font-semibold leading-snug text-danger";
const invalidRing = "shadow-[inset_0_0_0_1.5px_var(--danger)]";

export function draftPreview(d: TemplateDraft): PreviewSource {
  return {
    channel: d.channel,
    subject: d.channel === "SMS" ? null : d.subject,
    body: d.body,
    design: d.channel === "EMAIL" ? d.design : null,
    waHeader: d.waHeader,
    waFooter: d.waFooter,
    waButtons: d.waButtons,
  };
}

/**
 * The template editor: the form on the left, the message as it arrives on the right, live.
 * Personal fields are chips in the organisation's words; the value stays {{field}} text.
 */
export function TemplateEditor({
  draft,
  onChange,
  errors,
  onClearError,
  saved,
  people,
  personKey,
  onPerson,
  mode,
  onMode,
  words,
}: {
  draft: TemplateDraft;
  onChange: (d: TemplateDraft) => void;
  errors: DraftErrors;
  onClearError: (key: keyof DraftErrors) => void;
  /** The template as saved, when editing one: for the Meta note. */
  saved: LibraryTemplate | null;
  people: readonly PreviewPerson[];
  personKey: string;
  onPerson: (key: string) => void;
  mode: PreviewMode;
  onMode: (m: PreviewMode) => void;
  words: TemplateWords;
}) {
  const d = draft;
  const set = (over: Partial<TemplateDraft>) => onChange({ ...d, ...over });
  const subjectRef = useRef<FieldEditorHandle>(null);
  const bodyRef = useRef<FieldEditorHandle>(null);
  const target = useRef<FieldEditorHandle | null>(null);
  const keptDesign = useRef<EmailDesign | null>(null);
  const [drafting, setDrafting] = useState(false);
  const person = people.find((p) => p.key === personKey) ?? people[0]!;
  const first = person.values.contactFirstName?.trim() || person.name.split(" ")[0];
  const designed = d.channel === "EMAIL" && d.design !== null;
  const wa = d.channel === "WHATSAPP";
  const message = designed && d.design ? designText(d.design) : d.body;

  function count(): string {
    if (d.channel === "SMS") {
      const z = smsSize(fillText(d.body, person.values));
      return `With ${first}'s details: ${z.characters} characters, ${z.segments} SMS ${
        z.segments === 1 ? "part" : "parts"
      }. Up to 480 characters.`;
    }
    if (wa) return `${message.length.toLocaleString("en-GB")} of 1,024 characters.`;
    return `${message.length.toLocaleString("en-GB")} characters.`;
  }

  function pickChannel(channel: TemplateDraft["channel"]) {
    if (channel === d.channel) return;
    // A designed email keeps its words when it becomes a text message.
    const body = d.channel === "EMAIL" && d.design ? designText(d.design) : d.body;
    if (d.design) keptDesign.current = d.design;
    set({ channel, body, design: channel === "EMAIL" ? keptDesign.current : null });
    target.current = null;
  }

  function pickLayout(designedNext: boolean) {
    if (designedNext === designed) return;
    if (designedNext) {
      const design =
        keptDesign.current ?? (d.body.trim() ? designFromText(d.body) : starterDesign());
      set({ design });
    } else {
      keptDesign.current = d.design;
      set({ design: null, body: d.design ? designText(d.design) : d.body });
    }
    onClearError("body");
    target.current = null;
  }

  async function writeWithBrutus() {
    setDrafting(true);
    const before = d;
    const r = await draftMessageAction({
      playKey: d.purpose || null,
      channel: d.channel === "EMAIL" ? "email" : wa ? "whatsapp" : "sms",
      language: d.language,
      goal: d.name.trim(),
    });
    setDrafting(false);
    if (!r.ok) {
      notify.error(r.error.message);
      return;
    }
    const subject = d.channel === "EMAIL" && r.data.subject ? r.data.subject : d.subject;
    const design =
      designed && d.design ? { ...designFromText(r.data.body), style: d.design.style } : null;
    onChange({ ...d, subject, body: r.data.body, design: d.channel === "EMAIL" ? design : null });
    onClearError("body");
    onClearError("subject");
    notify.success(
      r.data.ai
        ? "Brutus wrote a draft. Read it before you save"
        : "Brutus is not available, so here is the standard message",
      { action: { label: "Undo", onClick: () => onChange(before) } },
    );
  }

  const insert = (key: string) => {
    const h = target.current ?? bodyRef.current;
    h?.insert(key);
  };

  const problems = wa
    ? waProblems({
        name: d.name,
        waName: d.waName,
        waCategory: d.waCategory || null,
        language: d.language,
        body: d.body,
        waHeader: d.waHeader || null,
        waFooter: d.waFooter || null,
        waButtons: d.waButtons.map((b) => ({ type: b.type, text: b.text, url: b.url })),
      })
    : [];
  const backToMeta = saved !== null && metaWordsChanged(d, saved);

  return (
    <div className="@container">
      <div className="grid items-start gap-[22px] @min-[860px]:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-[18px]">
          <div>
            <label htmlFor="tpl-name" className={label}>
              Name
            </label>
            <input
              id="tpl-name"
              value={d.name}
              onChange={(e) => {
                set({ name: e.target.value });
                onClearError("name");
              }}
              maxLength={80}
              autoComplete="off"
              placeholder={d.channel === "EMAIL" ? "Proposal follow up" : "First hello"}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby="tpl-name-hint"
              className={cn(field, errors.name && invalidRing)}
            />
            <p id="tpl-name-hint" className={errors.name ? errorText : hint}>
              {errors.name ??
                "Reps see this name when they pick a template. The channel shows on its own."}
            </p>
          </div>

          <div>
            <span id="tpl-channel" className={label}>
              Channel
            </span>
            <div
              role="radiogroup"
              aria-labelledby="tpl-channel"
              className="bg-soft inline-flex max-w-full flex-wrap rounded-full p-1"
            >
              {CHANNELS.map((c) => {
                const Icon = CHANNEL_ICON[c];
                return (
                  <button
                    key={c}
                    type="button"
                    role="radio"
                    aria-checked={d.channel === c}
                    onClick={() => pickChannel(c)}
                    className={cn(
                      "inline-flex h-9 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors",
                      d.channel === c ? "bg-ink text-shell" : "hover:bg-card",
                    )}
                  >
                    <Icon aria-hidden className="size-4" />
                    {CHANNEL_LABEL[c]}
                  </button>
                );
              })}
            </div>
          </div>

          {d.channel === "EMAIL" && (
            <div onFocusCapture={() => (target.current = subjectRef.current)}>
              <span id="tpl-subject" className={label}>
                Subject
              </span>
              <FieldEditor
                ref={subjectRef}
                value={d.subject}
                onChange={(subject) => {
                  set({ subject });
                  onClearError("subject");
                }}
                labels={words.labels}
                singleLine
                maxLength={150}
                aria-labelledby="tpl-subject"
                aria-describedby={errors.subject ? "tpl-subject-error" : undefined}
                className={cn(
                  "min-h-[50px] rounded-full px-[18px] py-[11px]",
                  errors.subject && invalidRing,
                )}
              />
              {errors.subject && (
                <p id="tpl-subject-error" className={errorText}>
                  {errors.subject}
                </p>
              )}
            </div>
          )}

          {wa && (
            <div>
              <label htmlFor="tpl-header" className={label}>
                Header <span className="text-mute font-medium">optional</span>
              </label>
              <input
                id="tpl-header"
                value={d.waHeader}
                onChange={(e) => set({ waHeader: e.target.value })}
                maxLength={60}
                autoComplete="off"
                placeholder="Your quote"
                aria-describedby="tpl-header-hint"
                className={field}
              />
              <p id="tpl-header-hint" className={hint}>
                A bold first line, up to 60 characters.
              </p>
            </div>
          )}

          <div>
            <div className="mb-1.5 flex flex-wrap items-center gap-2">
              <span id="tpl-message" className={cn(label, "mb-0")}>
                Message
              </span>
              {d.channel === "EMAIL" && (
                <div
                  role="radiogroup"
                  aria-label="Email layout"
                  className="bg-soft flex rounded-full p-1"
                >
                  {(
                    [
                      [false, "Plain"],
                      [true, "Designed"],
                    ] as const
                  ).map(([v, text]) => (
                    <button
                      key={text}
                      type="button"
                      role="radio"
                      aria-checked={designed === v}
                      onClick={() => pickLayout(v)}
                      className={cn(
                        "h-[26px] rounded-full px-3 text-xs font-semibold",
                        designed === v ? "bg-ink text-shell" : "hover:bg-card",
                      )}
                    >
                      {text}
                    </button>
                  ))}
                </div>
              )}
              <span className="flex-1" />
              <AppButton
                type="button"
                size="sm"
                variant="tertiary"
                icon={Sparkles}
                loading={drafting}
                onClick={writeWithBrutus}
              >
                Write with Brutus
              </AppButton>
            </div>
            {designed && d.design ? (
              <EmailDesigner
                design={d.design}
                onChange={(design) => {
                  set({ design });
                  onClearError("body");
                }}
                labels={words.labels}
                onTarget={(h) => (target.current = h)}
                invalid={Boolean(errors.body)}
              />
            ) : (
              <div onFocusCapture={() => (target.current = bodyRef.current)}>
                <FieldEditor
                  ref={bodyRef}
                  value={d.body}
                  onChange={(body) => {
                    set({ body });
                    onClearError("body");
                  }}
                  labels={words.labels}
                  minRows={d.channel === "EMAIL" ? 8 : 5}
                  maxLength={4000}
                  aria-labelledby="tpl-message"
                  aria-describedby="tpl-count"
                  className={cn("rounded-[22px] px-[18px] py-3.5", errors.body && invalidRing)}
                />
              </div>
            )}
            <p id="tpl-count" className={errors.body ? errorText : hint} aria-live="polite">
              {errors.body ?? count()}
            </p>
          </div>

          <div>
            <span id="tpl-fields" className={label}>
              Add a field
            </span>
            <div role="group" aria-labelledby="tpl-fields" className="flex flex-wrap gap-1.5">
              {MERGE_FIELDS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  // keep the cursor where it is in the text box
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => insert(f.key)}
                  title={`Adds the ${words.labels[f.key].toLowerCase()} where the cursor is`}
                  className="bg-card inline-flex h-8 items-center gap-1 rounded-full pr-3 pl-2.5 text-xs font-semibold shadow-[inset_0_0_0_1px_var(--line)] hover:shadow-[inset_0_0_0_1.5px_var(--ink)]"
                >
                  <Plus aria-hidden className="size-3" />
                  {words.labels[f.key]}
                </button>
              ))}
            </div>
            <p className={hint}>
              Click in the {d.channel === "EMAIL" ? "subject or message" : "message"}, then pick.
              Each field fills in from the record when a rep uses the template.
            </p>
          </div>

          <div className="grid gap-2.5 @min-[560px]:grid-cols-3">
            <Select
              id="tpl-stage"
              text="Offer it at"
              value={d.stageKey ?? ""}
              onChange={(v) => set({ stageKey: v || null })}
              options={[["", "Any stage"], ...words.stages.map((s) => [s.key, s.name] as const)]}
            />
            <Select
              id="tpl-play"
              text="For campaign"
              value={d.purpose ?? ""}
              onChange={(v) => set({ purpose: v || null })}
              options={[["", "Any campaign"], ...words.plays.map((p) => [p.key, p.title] as const)]}
            />
            <Select
              id="tpl-language"
              text="Language"
              value={d.language}
              onChange={(language) => set({ language })}
              options={LANGUAGES}
            />
          </div>

          {wa && (
            <fieldset className="border-line flex min-w-0 flex-col gap-3.5 border-t pt-4">
              <legend className="pr-2 text-sm font-semibold">WhatsApp parts Meta reviews</legend>
              <div className="grid gap-2.5 @min-[560px]:grid-cols-2">
                <Select
                  id="tpl-category"
                  text="Category"
                  value={d.waCategory}
                  onChange={(v) => set({ waCategory: v as TemplateDraft["waCategory"] })}
                  options={CATEGORIES}
                />
                <div>
                  <label htmlFor="tpl-footer" className={label}>
                    Footer <span className="text-mute font-medium">optional, no fields</span>
                  </label>
                  <input
                    id="tpl-footer"
                    value={d.waFooter}
                    onChange={(e) => set({ waFooter: e.target.value })}
                    maxLength={60}
                    autoComplete="off"
                    placeholder="Reply STOP to opt out"
                    className={field}
                  />
                </div>
              </div>
              <div>
                <span id="tpl-buttons" className={label}>
                  Buttons <span className="text-mute font-medium">up to three</span>
                </span>
                <div
                  role="group"
                  aria-labelledby="tpl-buttons"
                  className="flex flex-col items-start gap-1.5"
                >
                  {d.waButtons.map((b, i) => {
                    const edit = (over: Partial<typeof b>) =>
                      set({
                        waButtons: d.waButtons.map((x, j) => (j === i ? { ...x, ...over } : x)),
                      });
                    return (
                      <div
                        key={i}
                        className={cn(
                          "grid w-full items-center gap-1.5",
                          "grid-cols-[minmax(0,1fr)_34px]",
                          b.type === "URL"
                            ? "@min-[560px]:grid-cols-[140px_minmax(0,1fr)_minmax(0,1.3fr)_34px]"
                            : "@min-[560px]:grid-cols-[140px_minmax(0,1fr)_34px]",
                        )}
                      >
                        <span className="relative col-span-full @min-[560px]:col-span-1">
                          <select
                            value={b.type}
                            onChange={(e) => edit({ type: e.target.value as typeof b.type })}
                            aria-label={`Button ${i + 1} kind`}
                            className={cn(field, "h-[42px] cursor-pointer appearance-none pr-9")}
                          >
                            <option value="QUICK_REPLY">Quick reply</option>
                            <option value="URL">Link</option>
                          </select>
                          <ChevronDown
                            aria-hidden
                            className="text-mute pointer-events-none absolute top-1/2 right-3 size-4 -translate-y-1/2"
                          />
                        </span>
                        <input
                          id={`tpl-button-${i}`}
                          value={b.text}
                          onChange={(e) => {
                            edit({ text: e.target.value });
                            onClearError("buttons");
                          }}
                          maxLength={25}
                          placeholder="Button words"
                          aria-label={`Button ${i + 1} words`}
                          aria-invalid={errors.buttons && !b.text.trim() ? true : undefined}
                          className={cn(
                            field,
                            "h-[42px]",
                            errors.buttons && !b.text.trim() && invalidRing,
                          )}
                        />
                        {b.type === "URL" && (
                          <input
                            value={b.url}
                            onChange={(e) => edit({ url: e.target.value })}
                            maxLength={500}
                            inputMode="url"
                            placeholder="https://"
                            aria-label={`Button ${i + 1} link`}
                            // on a phone the link takes its own line under the words
                            className={cn(
                              field,
                              "order-last col-span-full h-[42px] @min-[560px]:order-none @min-[560px]:col-span-1",
                            )}
                          />
                        )}
                        <button
                          type="button"
                          aria-label={`Remove button ${i + 1}`}
                          title="Remove"
                          onClick={() => {
                            set({ waButtons: d.waButtons.filter((_, j) => j !== i) });
                            onClearError("buttons");
                          }}
                          className="bg-soft hover:bg-line grid size-[34px] place-items-center rounded-full"
                        >
                          <Trash2 aria-hidden className="size-3.5" />
                        </button>
                      </div>
                    );
                  })}
                  {d.waButtons.length < 3 && (
                    <AppButton
                      type="button"
                      size="sm"
                      variant="tertiary"
                      icon={Plus}
                      onClick={() =>
                        set({
                          waButtons: [...d.waButtons, { type: "QUICK_REPLY", text: "", url: "" }],
                        })
                      }
                    >
                      Add a button
                    </AppButton>
                  )}
                </div>
                {errors.buttons && <p className={errorText}>{errors.buttons}</p>}
              </div>
              {d.language !== "en" && (
                <p className={hint}>
                  Meta has no {LANGUAGES.find(([k]) => k === d.language)?.[1]} templates, so this
                  one is filed with Meta as English.
                </p>
              )}
              <div aria-live="polite">
                {problems.length === 0 ? (
                  <div className="bg-soft text-mute flex items-start gap-2 rounded-[18px] px-3.5 py-3 text-xs leading-snug">
                    <CheckCircle2 aria-hidden className="text-ink mt-px size-4 shrink-0" />
                    <span>
                      <b className="text-ink font-semibold">Ready for Meta.</b> Nothing here that
                      Meta usually refuses.
                    </span>
                  </div>
                ) : (
                  <div className="bg-soft text-mute rounded-[18px] px-3.5 py-3 text-xs leading-snug">
                    <b className="text-ink font-semibold">
                      {problems.length === 1 ? "1 thing" : `${problems.length} things`} Meta would
                      refuse
                    </b>
                    <ul className="mt-1.5 list-disc pl-[18px]">
                      {problems.map((p) => (
                        <li key={p}>{p}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
              {backToMeta && (
                <div className="bg-soft text-mute flex items-start gap-3 rounded-[18px] px-3.5 py-3 text-xs leading-snug">
                  <Info aria-hidden className="text-ink mt-0.5 size-4 shrink-0" />
                  <span>
                    <b className="text-ink block text-sm font-semibold">
                      Saving sends it back to Meta
                    </b>
                    Meta approved the old words. Until it approves the new ones, this template can
                    only reply to someone who wrote in the last 24 hours.
                  </span>
                </div>
              )}
            </fieldset>
          )}
        </div>

        <aside aria-label="Live preview" className="min-w-0 @min-[860px]:sticky @min-[860px]:top-0">
          <h3 className="mb-2.5 text-sm font-semibold">Preview</h3>
          <PreviewControls
            people={people}
            personKey={person.key}
            onPerson={onPerson}
            mode={mode}
            onMode={onMode}
            words={words}
          />
          <MessagePreview t={draftPreview(d)} person={person} labels={words.labels} mode={mode} />
          <PreviewNotes t={draftPreview(d)} person={person} labels={words.labels} />
        </aside>
      </div>
    </div>
  );
}

function Select({
  id,
  text,
  value,
  onChange,
  options,
}: {
  id: string;
  text: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly (readonly [string, string])[];
}) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={label}>
        {text}
      </label>
      <span className="relative block">
        <select
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className={cn(field, "cursor-pointer appearance-none truncate pr-10")}
        >
          {options.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </select>
        <ChevronDown
          aria-hidden
          className="text-mute pointer-events-none absolute top-1/2 right-4 size-4 -translate-y-1/2"
        />
      </span>
    </div>
  );
}
