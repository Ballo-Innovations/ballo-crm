"use client";

import { useRef, useState } from "react";
import { ArrowLeft, AtSign, Copy, Plus, Search, Sparkles, Trash2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState, GhostRows, NoResults } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import {
  SAMPLE_CONTACT,
  SMS_SINGLE,
  TOKENS,
  renderTokens,
  smsChunks,
  smsParts,
  unknownTokens,
} from "@/modules/studio/service";

import { PhonePreview } from "./phone-preview";
import { areaClass, fieldClass, labelClass, uid, useStored, when } from "./store";

export const PURPOSES = [
  ["Advert", "Promote products or services"],
  ["Personalised message", "Send tailored one-to-one messages"],
  ["Share a coupon", "Give out discount codes"],
  ["Collect leads", "Capture new interest"],
  ["Run a competition", "Contests and giveaways"],
] as const;
export type Purpose = (typeof PURPOSES)[number][0];

export type MessageTemplate = {
  id: string;
  name: string;
  channel: "sms" | "whatsapp";
  purpose: Purpose;
  body: string;
  button?: string;
  updatedAt: string;
};

/** Starter drafts per purpose: offline, filled with the intent the user typed. */
function draftFor(purpose: Purpose, intent: string, channel: "sms" | "whatsapp"): string {
  const about = intent.trim() || "our new fibre packages";
  const wa = channel === "whatsapp";
  switch (purpose) {
    case "Advert":
      return wa
        ? `Hi @name 👋\n\n${about}. Built for businesses in @city|"your area", installed in days, not weeks.\n\nWant a quote? Tap below.`
        : `@name, ${about}. Installed in days. Reply YES for a quote. STOP to opt out`;
    case "Personalised message":
      return `Hi @name, I was thinking about @company and ${about}. Do you have 10 minutes this week? Reply with a time.`;
    case "Share a coupon":
      return `@name, here's 15% off ${about}: code SAVE15, valid until Friday. Reply to claim. STOP to opt out`;
    case "Collect leads":
      return `Hi @name, is @company looking at ${about}? Reply 1 for a call back, 2 for a brochure.`;
    case "Run a competition":
      return `@name, win a free month of ${about}! Reply WIN by Friday to enter. T&Cs apply. STOP to opt out`;
  }
}

/** SMS and WhatsApp message templates with merge tags, a length counter and a phone preview. */
export function MessageStudio() {
  const [items, setItems, ready] = useStored<MessageTemplate[]>("messages", []);
  const [openId, setOpenId] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [channel, setChannel] = useState<"all" | "sms" | "whatsapp">("all");
  const [deleting, setDeleting] = useState<MessageTemplate | null>(null);

  const open = items.find((t) => t.id === openId) ?? null;
  const shown = items.filter(
    (t) =>
      (channel === "all" || t.channel === channel) &&
      `${t.name} ${t.body}`.toLowerCase().includes(q.trim().toLowerCase()),
  );

  function create() {
    const t: MessageTemplate = {
      id: uid("m"),
      name: "Untitled message",
      channel: "sms",
      purpose: "Advert",
      body: "",
      updatedAt: new Date().toISOString(),
    };
    setItems((all) => [t, ...all]);
    setOpenId(t.id);
  }

  if (open) {
    return (
      <MessageEditor
        key={open.id}
        template={open}
        onBack={() => setOpenId(null)}
        onSave={(t) => setItems((all) => all.map((x) => (x.id === t.id ? t : x)))}
      />
    );
  }

  return (
    <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
      {!ready ? (
        <GhostRows count={4} />
      ) : items.length === 0 ? (
        <EmptyState
          title="No message templates yet"
          text="Write an SMS or WhatsApp message once and reuse it in campaigns."
          actions={
            <AppButton variant="hero" icon={Plus} onClick={create}>
              New message template
            </AppButton>
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-0 flex-[1_1_240px]">
              <span className="sr-only">Search messages</span>
              <Search className="text-mute pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search messages"
                className={cn(fieldClass, "pl-10")}
              />
            </label>
            <div className="bg-soft flex gap-1 rounded-full p-1">
              {(["all", "sms", "whatsapp"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={channel === c}
                  onClick={() => setChannel(c)}
                  className={cn(
                    "rounded-full px-3 py-1.5 text-sm font-semibold",
                    channel === c ? "bg-card shadow-sm" : "",
                  )}
                >
                  {c === "all" ? "All" : c === "sms" ? "SMS" : "WhatsApp"}
                </button>
              ))}
            </div>
            <AppButton variant="hero" icon={Plus} onClick={create}>
              New message template
            </AppButton>
          </div>
          {shown.length === 0 ? (
            <NoResults
              title="No message matches"
              text="Try another word or channel."
              onClear={() => {
                setQ("");
                setChannel("all");
              }}
            />
          ) : (
            <ul className="grid gap-2 md:grid-cols-2">
              {shown.map((t) => (
                <li key={t.id} className="bg-soft flex flex-col gap-2 rounded-[20px] p-4">
                  <button
                    type="button"
                    onClick={() => setOpenId(t.id)}
                    className="flex flex-col gap-1 text-left"
                  >
                    <span className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate font-semibold">{t.name}</span>
                      <Pill>{t.channel === "sms" ? "SMS" : "WhatsApp"}</Pill>
                    </span>
                    <span className="text-mute line-clamp-2 text-sm">
                      {t.body || "Empty message"}
                    </span>
                  </button>
                  <div className="flex items-center gap-1">
                    <span className="text-mute flex-1 text-xs">
                      {t.purpose} · {when(t.updatedAt)}
                    </span>
                    <AppButton
                      size="sm"
                      variant="ghost"
                      icon={Copy}
                      aria-label={`Duplicate ${t.name}`}
                      onClick={() => {
                        setItems((all) => [
                          {
                            ...t,
                            id: uid("m"),
                            name: `${t.name} (copy)`,
                            updatedAt: new Date().toISOString(),
                          },
                          ...all,
                        ]);
                        notify.success(`Duplicated ${t.name}`);
                      }}
                    />
                    <AppButton
                      size="sm"
                      variant="ghost"
                      icon={Trash2}
                      aria-label={`Delete ${t.name}`}
                      onClick={() => setDeleting(t)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? "this message"}?`}
        description="It is removed from this browser. This can't be undone."
        actionLabel="Delete"
        destructive
        onConfirm={() => {
          setItems((all) => all.filter((t) => t.id !== deleting?.id));
          notify.success("Message deleted");
          setDeleting(null);
        }}
      />
    </section>
  );
}

function MessageEditor({
  template,
  onSave,
  onBack,
}: {
  template: MessageTemplate;
  onSave: (t: MessageTemplate) => void;
  onBack: () => void;
}) {
  const [t, setT] = useState(template);
  const [intent, setIntent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [showTags, setShowTags] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const edit = (over: Partial<MessageTemplate>) => {
    setT((x) => ({ ...x, ...over }));
    setDirty(true);
  };

  function insert(token: string) {
    const el = area.current;
    const at = el?.selectionStart ?? t.body.length;
    const end = el?.selectionEnd ?? at;
    const before = t.body.slice(0, at);
    const pad = before && !/\s$/.test(before) ? " " : "";
    const next = `${before}${pad}@${token}${t.body.slice(end)}`;
    edit({ body: next });
    setShowTags(false);
    requestAnimationFrame(() => {
      const pos = before.length + pad.length + token.length + 1;
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });
  }

  const rendered = renderTokens(t.body, SAMPLE_CONTACT);
  const parts = smsParts(rendered);
  const chunks = smsChunks(rendered);
  const unknown = unknownTokens(t.body);
  const optOut =
    t.channel === "sms" && t.purpose !== "Personalised message" && t.body && !/stop/i.test(t.body);

  return (
    <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
      <div className="flex flex-wrap items-center gap-2">
        <AppButton
          size="sm"
          variant="ghost"
          icon={ArrowLeft}
          onClick={() => {
            if (dirty && !window.confirm("Leave without saving your changes?")) return;
            onBack();
          }}
        >
          Messages
        </AppButton>
        <label className="min-w-0 flex-[1_1_220px]">
          <span className="sr-only">Template name</span>
          <input
            value={t.name}
            onChange={(e) => edit({ name: e.target.value })}
            className={cn(fieldClass, "font-semibold")}
          />
        </label>
        <AppButton
          size="sm"
          variant="primary"
          disabled={!dirty}
          onClick={() => {
            const saved = {
              ...t,
              name: t.name.trim() || "Untitled message",
              updatedAt: new Date().toISOString(),
            };
            onSave(saved);
            setT(saved);
            setDirty(false);
            notify.success(`Saved ${saved.name}`);
          }}
        >
          {dirty ? "Save" : "Saved"}
        </AppButton>
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex flex-col gap-4">
          <div>
            <span className={labelClass}>Channel</span>
            <div className="bg-soft flex gap-1 self-start rounded-full p-1 sm:inline-flex">
              {(["sms", "whatsapp"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={t.channel === c}
                  onClick={() => edit({ channel: c })}
                  className={cn(
                    "flex-1 rounded-full px-4 py-1.5 text-sm font-semibold",
                    t.channel === c ? "bg-card shadow-sm" : "",
                  )}
                >
                  {c === "sms" ? "SMS" : "WhatsApp"}
                </button>
              ))}
            </div>
          </div>

          <fieldset>
            <legend className={labelClass}>Purpose</legend>
            <div className="flex flex-wrap gap-2">
              {PURPOSES.map(([p, hint]) => (
                <button
                  key={p}
                  type="button"
                  title={hint}
                  aria-pressed={t.purpose === p}
                  onClick={() => edit({ purpose: p })}
                  className={cn(
                    "rounded-full border-[1.5px] px-3.5 py-2 text-sm",
                    t.purpose === p ? "bg-ink text-shell border-ink" : "border-line hover:bg-soft",
                  )}
                >
                  {p}
                </button>
              ))}
            </div>
          </fieldset>

          <div className="bg-soft flex flex-col gap-2 rounded-[20px] p-3">
            <label htmlFor="intent" className="flex items-center gap-1.5 text-[13px] font-semibold">
              <Sparkles className="size-4" /> Draft a starting point
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="intent"
                value={intent}
                onChange={(e) => setIntent(e.target.value)}
                placeholder="What is it about? e.g. 20% off business fibre this month"
                className={cn(fieldClass, "bg-card min-w-0 flex-[1_1_240px]")}
              />
              <AppButton
                variant="secondary"
                onClick={() => {
                  if (t.body.trim() && !window.confirm("Replace the message with a new draft?"))
                    return;
                  edit({ body: draftFor(t.purpose, intent, t.channel) });
                  notify.success("Draft added. Edit it below.");
                }}
              >
                {t.body.trim() ? "Draft again" : "Draft it"}
              </AppButton>
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="body" className="text-[13px] font-semibold">
                Message
              </label>
              <div className="relative">
                <AppButton
                  size="sm"
                  variant="tertiary"
                  icon={AtSign}
                  aria-expanded={showTags}
                  onClick={() => setShowTags((s) => !s)}
                >
                  Insert a tag
                </AppButton>
                {showTags && (
                  <div className="bg-card border-line absolute right-0 z-20 mt-1 w-60 rounded-[18px] border p-2 shadow-lg">
                    {(["Contact", "Location", "Details"] as const).map((g) => (
                      <div key={g} className="mb-1">
                        <p className="text-mute px-2 py-1 text-[11px] font-semibold uppercase">
                          {g}
                        </p>
                        {TOKENS.filter((x) => x.group === g).map((x) => (
                          <button
                            key={x.key}
                            type="button"
                            onClick={() => insert(x.key)}
                            className="hover:bg-soft flex w-full items-center justify-between rounded-full px-2 py-1.5 text-left text-sm"
                          >
                            <span>{x.label}</span>
                            <code className="text-mute text-xs">@{x.key}</code>
                          </button>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <textarea
              id="body"
              ref={area}
              rows={7}
              value={t.body}
              onChange={(e) => edit({ body: e.target.value })}
              placeholder="Hi @name, ..."
              className={areaClass}
            />
            <p className="text-mute mt-1.5 text-xs" aria-live="polite">
              {t.channel === "sms"
                ? `${[...rendered].length} characters · ${parts} SMS`
                : `${[...rendered].length} / 1,024 characters`}
              {" · "}a fallback reads <code>@city|&quot;your area&quot;</code>
            </p>
          </div>

          {t.channel === "whatsapp" && (
            <label>
              <span className={labelClass}>Button label (optional)</span>
              <input
                value={t.button ?? ""}
                onChange={(e) => edit({ button: e.target.value })}
                placeholder="Get a quote"
                className={fieldClass}
              />
            </label>
          )}

          {(unknown.length > 0 || parts > 1 || optOut) && (
            <ul className="flex flex-col gap-1.5 text-sm">
              {unknown.length > 0 && (
                <li className="bg-soft rounded-[16px] px-3 py-2">
                  Unknown tag{unknown.length > 1 ? "s" : ""}:{" "}
                  {unknown.map((u) => `@${u}`).join(", ")}. It will be sent as typed.
                </li>
              )}
              {t.channel === "sms" && parts > 1 && (
                <li className="bg-soft rounded-[16px] px-3 py-2">
                  Over {SMS_SINGLE} characters, so it goes as {parts} SMS and costs {parts} times as
                  much.
                </li>
              )}
              {optOut && (
                <li className="bg-soft rounded-[16px] px-3 py-2">
                  Marketing SMS should say how to opt out, e.g. &quot;STOP to opt out&quot;.
                </li>
              )}
            </ul>
          )}
        </div>

        <aside className="flex flex-col gap-3">
          <p className="text-mute text-center text-xs">
            As {SAMPLE_CONTACT.name} at {SAMPLE_CONTACT.company} sees it
          </p>
          <PhonePreview
            channel={t.channel}
            sender={t.channel === "sms" ? "INFRATEL" : "Infratel"}
            text={rendered}
            button={t.button}
          />
          {t.channel === "sms" && chunks.length > 1 && (
            <ol className="flex flex-col gap-1 text-xs">
              {chunks.map((c, i) => (
                <li key={i} className="bg-soft rounded-[12px] px-3 py-2">
                  <span className="font-semibold">Part {i + 1}:</span> {c}
                </li>
              ))}
            </ol>
          )}
        </aside>
      </div>
    </section>
  );
}
