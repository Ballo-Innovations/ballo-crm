"use client";

import { useVocabulary } from "@/components/industry/industry-provider";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  Clock,
  Eye,
  FlaskConical,
  Megaphone,
  Paperclip,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  UserPlus,
  Users,
  Target,
} from "lucide-react";
import { LeadStatus, Tier } from "@prisma/client";
import Link from "next/link";

import { InputViews, PasteView } from "@/components/assist/input-views";
import { notify } from "@/components/feedback/notify";
import { planGoalAction } from "@/modules/assist/actions";
import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { LoaderPill } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import {
  campaignAudienceAction,
  campaignSuggestionsAction,
  checkMessageAction,
  draftMessageAction,
  draftOwnAction,
  enrolAction,
  launchCampaignAction,
  listSequencesAction,
  previewMessageAction,
  followUpTasksAction,
} from "@/modules/campaigns/actions";
import {
  GOAL_LABEL,
  type CampaignKey,
  type CampaignSuggestion,
  type CheckNote,
} from "@/modules/campaigns/service";
import {
  LANGUAGE_LABEL,
  LANGUAGES,
  TONE_LABEL,
  TONES,
  type Language,
  type LaunchOutcome,
  type OwnDraft,
  type Tone,
} from "@/modules/campaigns/types";
import { materialOptionsAction } from "@/modules/materials/actions";
import { listAudienceAction } from "@/modules/messages/actions";
import {
  AUDIENCE_LABEL,
  AUDIENCES,
  BULK_MAX,
  CHANNEL_LABEL,
  EMAIL_SUBJECT_MAX,
  MESSAGE_CHANNELS,
  WHATSAPP_TITLE_MAX,
  type Audience,
  type AudienceMember,
  type MessageChannel,
} from "@/modules/messages/types";
import { LEAD_STATUS_LABEL } from "@/modules/pipeline/types";
import { listComposerTemplatesAction } from "@/modules/templates/actions";
import { MERGE_FIELDS } from "@/modules/templates/service";
import type { TemplateRow } from "@/modules/templates/types";

import { FieldEditor, type FieldEditorHandle } from "./field-editor";
import { CHANNEL_ICON } from "./thread-view";

const field =
  "bg-soft w-full rounded-2xl border-[1.5px] border-transparent px-3.5 py-2.5 text-sm outline-none focus-visible:border-ink placeholder:text-mute";

const BODY_MAX: Record<MessageChannel, number> = { sms: 480, email: 10_000, whatsapp: 1000 };
const TEMPLATE_CHANNEL = { sms: "SMS", email: "EMAIL", whatsapp: "WHATSAPP" } as const;

type Step = "audience" | "recipients" | "message" | "done";
const STEPS: { key: Exclude<Step, "done">; label: string }[] = [
  { key: "audience", label: "Audience" },
  { key: "recipients", label: "Recipients" },
  { key: "message", label: "Message" },
];
type When = "NOW" | "BEST_TIME" | "SCHEDULED";

/**
 * New message, audience first: pick a suggested campaign (renewals, stalled deals, new leads...)
 * or an audience of your own, choose who gets it, then write it with help: the campaign's own
 * message, a saved template, or a Brutus draft in a tone and language; personal fields, a
 * preview for a real person, the message checker, an optional version B, a library link, and
 * when to send. Big sends wait for approval; quiet hours and the daily limit are kept.
 */
export function ComposeFlow({
  open,
  canAddContact,
  initialPlay = null,
  onClose,
  onAddContact,
  onOpenConversation,
  onSent,
}: {
  open: boolean;
  canAddContact: boolean;
  initialPlay?: CampaignKey | null;
  onClose: () => void;
  onAddContact: () => void;
  onOpenConversation: (contactId: string) => void;
  onSent: () => void;
}) {
  const TIER_LABEL = useVocabulary().labels.tier;
  const [step, setStep] = useState<Step>("audience");
  const [channel, setChannel] = useState<MessageChannel>("sms");
  const [play, setPlay] = useState<CampaignSuggestion | null>(null);
  const [suggestions, setSuggestions] = useState<CampaignSuggestion[] | null | "error">(null);
  const [audience, setAudience] = useState<Audience>("contacts");
  const [tier, setTier] = useState<Tier | null>(null);
  const [leadStatus, setLeadStatus] = useState<LeadStatus | null>(null);
  const [q, setQ] = useState("");
  const [members, setMembers] = useState<AudienceMember[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [abOn, setAbOn] = useState(false);
  const [subjectB, setSubjectB] = useState("");
  const [bodyB, setBodyB] = useState("");
  const [tone, setTone] = useState<Tone>("friendly");
  const [language, setLanguage] = useState<Language>("en");
  /** How the shared message came about: Brutus, the standard one (Brutus down), or typed. */
  const [draftState, setDraftState] = useState<"idle" | "loading" | "ai" | "standard">("idle");
  const [draftedFor, setDraftedFor] = useState<string | null>(null);
  const [own, setOwn] = useState<OwnDraft[]>([]);
  const [ownLoading, setOwnLoading] = useState(false);
  const [openRow, setOpenRow] = useState<"when" | "attach" | "ab" | "preview" | null>(null);
  const [notes, setNotes] = useState<CheckNote[]>([]);
  const [preview, setPreview] = useState<{ name: string; subject: string; body: string } | null>(
    null,
  );
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [templateId, setTemplateId] = useState<string | null>(null);
  const [materials, setMaterials] = useState<{ id: string; title: string }[]>([]);
  const [materialId, setMaterialId] = useState<string>("");
  const [sequences, setSequences] = useState<{ id: string; name: string }[]>([]);
  const [sequenceId, setSequenceId] = useState("");
  const [enrolling, setEnrolling] = useState(false);
  const [meetingLink, setMeetingLink] = useState("");
  const [when, setWhen] = useState<When>("NOW");
  const [scheduledAt, setScheduledAt] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<LaunchOutcome | null>(null);
  const [audienceView, setAudienceView] = useState<string>("goal");
  const [planning, startPlanning] = useTransition();
  // The goal typed in "Start from the goal": the message step drafts from it once.
  const goalText = useRef<string | null>(null);

  function planFromGoalText(goal: string) {
    if (goal.trim().length < 5) return void notify.info("Say what the message should achieve.");
    startPlanning(async () => {
      const r = await planGoalAction(goal);
      if (!r.ok) return void notify.error(r.error.message);
      const plan = r.data;
      goalText.current = goal.trim();
      const s = Array.isArray(suggestions)
        ? suggestions.find((x) => x.key === plan.playKey)
        : undefined;
      if (s) {
        choosePlay(s);
        if (plan.channel) setChannel(plan.channel);
        notify.success(`Using the "${s.title}" campaign. Pick who gets it.`);
        return;
      }
      setPlay(null);
      setAudience(plan.audience);
      setTier(plan.tier);
      setLeadStatus(plan.leadStatus);
      if (plan.channel) setChannel(plan.channel);
      setPicked(new Set());
      setStep("recipients");
      notify.success("Audience set from your goal. Pick who gets it.");
    });
  }
  const [sending, start] = useTransition();
  const seq = useRef(0);
  const draftSeq = useRef(0);
  const bodyRef = useRef<FieldEditorHandle>(null);

  // A fresh start each time it opens; the suggestions load straight away.
  useEffect(() => {
    if (!open) return;
    setStep("audience");
    setPlay(null);
    setSubject("");
    setBody("");
    setAbOn(false);
    setSubjectB("");
    setBodyB("");
    setPicked(new Set());
    setOutcome(null);
    setError(null);
    setQ("");
    setWhen("NOW");
    setMaterialId("");
    setMeetingLink("");
    setTemplateId(null);
    setDraftState("idle");
    setDraftedFor(null);
    setOwn([]);
    setOpenRow(null);
    setSuggestions(null);
    campaignSuggestionsAction().then((r) => {
      if (!r.ok) return setSuggestions("error");
      setSuggestions(r.data);
      const first = initialPlay ? r.data.find((s) => s.key === initialPlay) : null;
      if (first) choosePlay(first);
    });
    listSequencesAction().then((r) => {
      if (r.ok)
        setSequences(r.data.filter((x) => x.active).map((x) => ({ id: x.id, name: x.name })));
    });
    materialOptionsAction().then((r) => {
      if (r.ok) setMaterials(r.data.map((m) => ({ id: m.id, title: m.title })));
    });
  }, [open, initialPlay]);

  const choosePlay = (s: CampaignSuggestion) => {
    setPlay(s);
    setChannel(s.channel);
    setAudience(s.audience);
    setPicked(new Set());
    setStep("recipients");
  };

  // The people, whenever the recipients step is shown or its filters change.
  useEffect(() => {
    if (!open || step !== "recipients") return;
    const n = ++seq.current;
    setMembers(null);
    const t = setTimeout(
      async () => {
        const r = play
          ? await campaignAudienceAction({ playKey: play.key, channel })
          : await listAudienceAction({ audience, channel, q, tier, leadStatus });
        if (n !== seq.current) return;
        if (!r.ok) {
          setMembers([]);
          notify.error(r.error.message);
          return;
        }
        const list =
          play && q
            ? r.data.filter((m) => `${m.name} ${m.detail}`.toLowerCase().includes(q.toLowerCase()))
            : r.data;
        setMembers(list);
        // A campaign starts with everyone it can reach picked.
        if (play && !q) setPicked(new Set(list.filter((m) => !m.blocked).map((m) => m.id)));
      },
      q ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [open, step, play, audience, channel, q, tier, leadStatus]);

  // The message step: the campaign's own message to start from, and the saved templates.
  useEffect(() => {
    if (!open || step !== "message") return;
    listComposerTemplatesAction({ channel: TEMPLATE_CHANNEL[channel] }).then((r) => {
      if (r.ok) setTemplates(r.data.templates);
    });
    const goal = goalText.current;
    if (goal && !body.trim()) {
      // "Start from the goal": Brutus drafts the message from it.
      goalText.current = null;
      void audienceDraft(false, play ? undefined : goal.slice(0, 280));
    } else if (play && draftedFor !== `${play.key}:${channel}`) {
      // A campaign is drafted by Brutus as soon as its message step opens, for this channel.
      void audienceDraft(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, step, channel, play]);

  // The checker and the preview follow the text, a moment after typing stops.
  // The preview shows someone on the shared message; those with their own see it in their card.
  const firstPicked = useMemo(() => {
    const ownIds = new Set(own.map((o) => o.id));
    return [...picked].find((id) => !ownIds.has(id)) ?? null;
  }, [picked, own]);
  useEffect(() => {
    if (!open || step !== "message") return;
    const t = setTimeout(async () => {
      const c = await checkMessageAction({ channel, subject, body });
      if (c.ok) setNotes(c.data);
      if (firstPicked && body.trim()) {
        const p = await previewMessageAction({
          playKey: play?.key ?? null,
          audience,
          channel,
          id: firstPicked,
          subject,
          body,
        });
        if (p.ok) setPreview(p.data);
      } else setPreview(null);
    }, 400);
    return () => clearTimeout(t);
  }, [open, step, channel, subject, body, firstPicked, play, audience]);

  const reachable = useMemo(() => (members ?? []).filter((m) => !m.blocked), [members]);
  const allPicked = reachable.length > 0 && reachable.every((m) => picked.has(m.id));
  const needsSubject = channel !== "sms";
  const subjectLabel = channel === "email" ? "Subject" : "Title";
  const subjectMax = channel === "email" ? EMAIL_SUBJECT_MAX : WHATSAPP_TITLE_MAX;

  const insertField = (key: string) => bodyRef.current?.insert(key);

  /** Brutus writes the shared message and, for those who need it, their own. */
  const audienceDraft = async (regenerate: boolean, goalOverride?: string) => {
    const n = ++draftSeq.current;
    setDraftState("loading");
    const req = {
      playKey: play?.key ?? null,
      channel,
      tone,
      language,
      goal: goalOverride ?? (play ? "" : body.slice(0, 280)),
      audience,
      ids: [...picked],
      regenerate,
    };
    setOwn([]);
    setOwnLoading(false);
    const r = await draftMessageAction({ ...req, contactId: null });
    if (n !== draftSeq.current) return;
    if (!r.ok) {
      setDraftState(body.trim() ? "standard" : "idle");
      notify.error(r.error.message);
      return;
    }
    setSubject(r.data.subject);
    setBody(r.data.body);
    setTemplateId(null);
    setDraftedFor(`${play?.key ?? "goal"}:${channel}`);
    setDraftState(r.data.ai ? "ai" : "standard");
    // The shared message is on screen; the own messages follow, so nobody waits for the slowest.
    if (!r.data.ai || picked.size < 2) return;
    setOwnLoading(true);
    const o = await draftOwnAction(req);
    if (n !== draftSeq.current) return;
    setOwnLoading(false);
    if (o.ok) setOwn(o.data);
  };

  const send = () => {
    if (needsSubject && !subject.trim()) return setError(`Add a ${subjectLabel.toLowerCase()}.`);
    if (!body.trim()) return setError("Write a message first.");
    if (abOn && !bodyB.trim()) return setError("Write version B, or remove it.");
    if (when === "SCHEDULED" && !scheduledAt) return setError("Pick when to send.");
    if (
      [subject, body, abOn ? bodyB : ""].some((t) => t.includes("{{meeting_link}}")) &&
      !/^https?:\/\/\S+$/i.test(meetingLink.trim())
    )
      return setError("Add the link for the call to action, starting with https://.");
    setError(null);
    const ids = [...picked];
    start(async () => {
      const r = await launchCampaignAction({
        playKey: play?.key ?? null,
        audience,
        channel,
        ids,
        subject,
        body,
        variantB: abOn ? { subject: subjectB, body: bodyB } : null,
        own: own.filter((o) => picked.has(o.id) && o.body.trim()),
        sendTime: when,
        scheduledAt: when === "SCHEDULED" ? new Date(scheduledAt).toISOString() : null,
        materialId: materialId || null,
        templateId,
        meetingLink,
      });
      if (!r.ok) return setError(r.error.message);
      onSent();
      // One contact sent now: straight to the conversation, as a single send always did.
      if (
        audience === "contacts" &&
        ids.length === 1 &&
        r.data.sent === 1 &&
        r.data.status === "SENT"
      ) {
        notify.success(`${CHANNEL_LABEL[channel]} sent`);
        onOpenConversation(ids[0]!);
        return;
      }
      setOutcome(r.data);
      setStep("done");
    });
  };

  const names = new Map((members ?? []).map((m) => [m.id, m.name]));
  const ownPicked = own.filter((o) => picked.has(o.id));
  const sharedCount = Math.max(0, picked.size - ownPicked.length);
  const usableFields = MERGE_FIELDS.filter(
    (f) =>
      !["deal_amount"].includes(f.key) &&
      (f.key !== "deal_name" || play?.key === "closing_deals" || play?.key === "stalled_deals") &&
      (f.key !== "renewal_date" || play?.key === "renewals") &&
      (f.key !== "product" || play?.key === "upsell"),
  );

  return (
    <DockedDrawer
      record={false}
      open={open}
      onClose={onClose}
      title={play ? play.title : "New message"}
      subtitle={
        step === "done"
          ? "Done"
          : play
            ? `${GOAL_LABEL[play.goal]} campaign`
            : "Choose who, then write it with help"
      }
    >
      {step !== "done" && (
        <ol aria-label="Steps" className="flex items-center gap-1.5 text-xs font-semibold">
          {STEPS.map((s, i) => {
            const at = STEPS.findIndex((x) => x.key === step);
            const state = i < at ? "done" : i === at ? "current" : "next";
            return (
              <li
                key={s.key}
                aria-current={state === "current" ? "step" : undefined}
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-2.5 py-1",
                  state === "current" && "bg-ink text-shell",
                  state === "done" && "bg-soft",
                  state === "next" && "text-mute",
                )}
              >
                {state === "done" ? (
                  <Check aria-hidden className="size-3.5" />
                ) : (
                  <span>{i + 1}</span>
                )}
                {s.label}
              </li>
            );
          })}
        </ol>
      )}

      {step === "audience" && (
        <InputViews
          view={audienceView}
          onViewChange={setAudienceView}
          formLabel="Choose the audience"
          views={[
            {
              key: "goal",
              label: "Start from the goal",
              icon: Target,
              content: (
                <PasteView
                  placeholder="What should this message achieve? For example: win back last year's lost fibre deals with the new 3-year pricing"
                  button="Plan it"
                  rows={4}
                  pending={planning}
                  onText={planFromGoalText}
                />
              ),
            },
          ]}
          form={
            <div className="flex flex-col gap-4">
              <section aria-labelledby="suggested-h" className="flex flex-col gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles aria-hidden className="size-4" />
                  <h3 id="suggested-h" className="text-sm font-semibold">
                    Suggested campaigns
                  </h3>
                </div>
                <p className="text-mute text-xs">
                  Worked out from your pipeline, leads, contracts and accounts right now.
                </p>
                {suggestions === null ? (
                  <LoaderPill label="Finding campaigns worth running" />
                ) : suggestions === "error" ? (
                  <p role="alert" className="text-danger text-sm">
                    Could not load suggestions. Choose your own audience below.
                  </p>
                ) : suggestions.length === 0 ? (
                  <p className="text-mute bg-soft rounded-2xl p-3.5 text-sm">
                    Nothing needs a campaign right now: no new leads, renewals, stalled deals or
                    quiet key accounts. Choose your own audience below.
                  </p>
                ) : (
                  <ul aria-label="Suggested campaigns" className="flex flex-col gap-1.5">
                    {suggestions.map((s) => {
                      const Icon = CHANNEL_ICON[s.channel];
                      return (
                        <li key={s.key}>
                          <button
                            type="button"
                            data-testid="campaign-suggestion"
                            onClick={() => choosePlay(s)}
                            className="border-line hover:bg-soft flex w-full items-start gap-3 rounded-2xl border p-3.5 text-left transition-colors"
                          >
                            <Megaphone aria-hidden className="mt-0.5 size-4 shrink-0" />
                            <span className="min-w-0 flex-1">
                              <span className="flex flex-wrap items-center gap-1.5">
                                <span className="text-sm font-semibold">{s.title}</span>
                                <Pill>{GOAL_LABEL[s.goal]}</Pill>
                              </span>
                              <span className="text-mute mt-0.5 block text-xs">{s.why}</span>
                              {s.after && (
                                <span className="text-mute mt-0.5 block text-xs">{s.after}</span>
                              )}
                            </span>
                            <span className="flex shrink-0 flex-col items-end gap-1">
                              <span className="text-sm font-bold tabular-nums">{s.count}</span>
                              <span className="text-mute inline-flex items-center gap-1 text-xs">
                                <Icon aria-hidden className="size-3" />
                                {CHANNEL_LABEL[s.channel]}
                              </span>
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section aria-labelledby="own-h" className="flex flex-col gap-3">
                <h3 id="own-h" className="text-sm font-semibold">
                  Or choose your own audience
                </h3>
                <ChannelPicker channel={channel} onChange={setChannel} />
                <div role="radiogroup" aria-label="Audience" className="grid grid-cols-2 gap-2">
                  {AUDIENCES.map((a) => {
                    const on = a === audience;
                    return (
                      <button
                        key={a}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => {
                          setAudience(a);
                          setPicked(new Set());
                        }}
                        className={cn(
                          "flex flex-col items-start gap-1 rounded-2xl border-[1.5px] p-3.5 text-left transition-colors",
                          on ? "border-ink bg-soft" : "border-line hover:bg-soft",
                        )}
                      >
                        <span className="text-sm font-semibold">{AUDIENCE_LABEL[a]}</span>
                        <span className="text-mute text-xs">
                          {a === "contacts"
                            ? "People on your accounts. Their messages show here, by conversation."
                            : "Worked leads not converted yet. A new lead you message moves to Contacted."}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {audience === "contacts" ? (
                  <FilterChips
                    label="Account tier"
                    value={tier}
                    options={Object.values(Tier).map((t) => ({ value: t, label: TIER_LABEL[t] }))}
                    onChange={setTier}
                  />
                ) : (
                  <FilterChips
                    label="Lead status"
                    value={leadStatus}
                    options={Object.values(LeadStatus).map((s) => ({
                      value: s,
                      label: LEAD_STATUS_LABEL[s],
                    }))}
                    onChange={setLeadStatus}
                  />
                )}
                <div className="flex justify-end">
                  <AppButton
                    icon={Users}
                    onClick={() => {
                      setPlay(null);
                      setStep("recipients");
                    }}
                  >
                    Next: recipients
                  </AppButton>
                </div>
              </section>
            </div>
          }
        />
      )}

      {step === "recipients" && (
        <div className="flex min-h-0 flex-col gap-3">
          {play && <ChannelPicker channel={channel} onChange={setChannel} />}
          <label className="bg-soft flex h-11 shrink-0 items-center gap-2 rounded-full px-4">
            <Search aria-hidden className="text-mute size-4 shrink-0" />
            <span className="sr-only">Search {AUDIENCE_LABEL[audience].toLowerCase()}</span>
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={
                audience === "contacts" ? "Search a name or account" : "Search a name or company"
              }
              className="placeholder:text-mute min-w-0 flex-1 bg-transparent text-sm outline-none"
            />
          </label>

          {members === null ? (
            <LoaderPill label={`Loading ${AUDIENCE_LABEL[audience].toLowerCase()}`} />
          ) : members.length === 0 ? (
            <p className="text-mute py-4 text-center text-sm">
              {q
                ? `No ${AUDIENCE_LABEL[audience].toLowerCase()} match "${q}".`
                : play
                  ? "Nobody is in this campaign any more."
                  : `No ${AUDIENCE_LABEL[audience].toLowerCase()} in this audience.`}
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 px-1 text-xs">
                <label className="flex items-center gap-2 font-semibold">
                  <input
                    type="checkbox"
                    checked={allPicked}
                    disabled={reachable.length === 0}
                    onChange={() =>
                      setPicked(allPicked ? new Set() : new Set(reachable.map((m) => m.id)))
                    }
                    className="accent-ink size-4"
                  />
                  Select all who can get {CHANNEL_LABEL[channel]} ({reachable.length})
                </label>
                {members.length >= BULK_MAX && (
                  <span className="text-mute">First {BULK_MAX}. Search to narrow.</span>
                )}
              </div>
              <ul aria-label="Recipients" className="flex flex-col gap-0.5">
                {members.map((m) => (
                  <li key={m.id}>
                    <label
                      className={cn(
                        "flex items-center gap-3 rounded-2xl p-2.5",
                        m.blocked ? "opacity-50" : "hover:bg-soft cursor-pointer",
                      )}
                    >
                      <input
                        type="checkbox"
                        disabled={!!m.blocked}
                        checked={picked.has(m.id)}
                        onChange={() =>
                          setPicked((p) => {
                            const next = new Set(p);
                            if (next.has(m.id)) next.delete(m.id);
                            else next.add(m.id);
                            return next;
                          })
                        }
                        className="accent-ink size-4 shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{m.name}</span>
                        <span className="text-mute block truncate text-xs">
                          {m.blocked ? m.blocked : `${m.detail} · ${m.address}`}
                        </span>
                        {"bestChannel" in m &&
                          typeof m.bestChannel === "string" &&
                          m.bestChannel !== channel && (
                            <span data-best-channel className="text-mute block text-xs">
                              Answers most on{" "}
                              {CHANNEL_LABEL[m.bestChannel as keyof typeof CHANNEL_LABEL]}
                            </span>
                          )}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}

          {canAddContact && audience === "contacts" && !play && (
            <button
              type="button"
              onClick={onAddContact}
              className="text-mute hover:text-ink inline-flex items-center gap-1.5 self-start text-xs font-semibold underline-offset-2 hover:underline"
            >
              <UserPlus aria-hidden className="size-3.5" />
              Not on file? Add a contact
            </button>
          )}

          {sequences.length > 0 && picked.size > 0 && (
            <div className="bg-soft flex flex-wrap items-center gap-2 rounded-2xl p-3 text-xs">
              <span className="font-semibold">Or follow up over time:</span>
              <select
                aria-label="Sequence"
                value={sequenceId}
                onChange={(e) => setSequenceId(e.target.value)}
                className="bg-card h-8 rounded-full px-3"
              >
                <option value="">Pick a sequence…</option>
                {sequences.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
              <AppButton
                size="sm"
                variant="secondary"
                loading={enrolling}
                disabled={!sequenceId}
                onClick={async () => {
                  setEnrolling(true);
                  const r = await enrolAction({ sequenceId, audience, ids: [...picked] });
                  setEnrolling(false);
                  if (!r.ok) {
                    notify.error(r.error.message);
                    return;
                  }
                  notify.success(
                    `${r.data.enrolled} added to the sequence${r.data.skipped ? `, ${r.data.skipped} already on one` : ""}`,
                  );
                  onSent();
                  onClose();
                }}
              >
                Add {picked.size} to sequence
              </AppButton>
            </div>
          )}

          <div className="bg-card border-line sticky -bottom-5 z-10 -mx-6 -mb-5 flex justify-between gap-2 border-t px-6 py-4">
            <AppButton variant="secondary" icon={ArrowLeft} onClick={() => setStep("audience")}>
              Back
            </AppButton>
            <AppButton onClick={() => setStep("message")} disabled={picked.size === 0}>
              {picked.size === 0
                ? "Pick who gets it"
                : `Next: write to ${picked.size} ${picked.size === 1 ? "person" : "people"}`}
            </AppButton>
          </div>
        </div>
      )}

      {step === "message" && (
        <form
          className="flex flex-col gap-3"
          aria-label="Write the message"
          onSubmit={(e) => {
            e.preventDefault();
            send();
          }}
        >
          <ChannelPicker channel={channel} onChange={setChannel} />

          <BrutusBar
            state={draftState}
            hasPlay={!!play}
            people={picked.size}
            ownCount={ownPicked.length}
            ownLoading={ownLoading}
            tone={tone}
            language={language}
            onTone={setTone}
            onLanguage={setLanguage}
            onDraft={() => audienceDraft(draftState !== "idle")}
            templates={
              templates.length > 0 ? (
                <label className="flex items-center gap-1.5 text-xs">
                  <span className="sr-only">Use a saved template</span>
                  <select
                    value=""
                    onChange={(e) => {
                      const t = templates.find((x) => x.id === e.target.value);
                      if (!t) return;
                      setSubject(t.subject ?? "");
                      setBody(t.body);
                      setTemplateId(t.id);
                      setOwn([]);
                      setDraftState("idle");
                    }}
                    className="bg-card h-[30px] rounded-full px-2.5 text-xs font-semibold"
                  >
                    <option value="">Use a saved template…</option>
                    {[...templates]
                      .sort(
                        (a, b) =>
                          Number(b.purpose === play?.key) - Number(a.purpose === play?.key) ||
                          Number(b.waStatus === "APPROVED") - Number(a.waStatus === "APPROVED"),
                      )
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                          {channel === "whatsapp" && t.waStatus === "APPROVED"
                            ? " (Meta approved)"
                            : ""}
                        </option>
                      ))}
                  </select>
                </label>
              ) : null
            }
          />

          {draftState === "loading" ? (
            <div aria-hidden className="bg-soft flex flex-col gap-2.5 rounded-2xl p-4">
              {["w-2/5", "w-full", "w-11/12", "w-3/5"].map((w) => (
                <span key={w} className={cn("bg-line h-3 animate-pulse rounded-md", w)} />
              ))}
            </div>
          ) : (
            <>
              {ownPicked.length > 0 && (
                <h3 className="text-[13px] font-semibold">
                  Message for {sharedCount} {sharedCount === 1 ? "person" : "people"}
                </h3>
              )}
              {needsSubject && (
                <div className="flex flex-col gap-1.5">
                  <span
                    className={cn("text-[13px] font-semibold", ownPicked.length > 0 && "sr-only")}
                  >
                    {subjectLabel}
                  </span>
                  <FieldEditor
                    singleLine
                    value={subject}
                    maxLength={subjectMax}
                    onChange={setSubject}
                    aria-label={subjectLabel}
                  />
                </div>
              )}
              <div className="flex flex-col gap-1.5">
                <span
                  id="compose-body-label"
                  className={cn("text-[13px] font-semibold", ownPicked.length > 0 && "sr-only")}
                >
                  Message
                </span>
                <FieldEditor
                  ref={bodyRef}
                  id="compose-body"
                  aria-labelledby="compose-body-label"
                  aria-describedby="compose-count"
                  value={body}
                  onChange={setBody}
                  minRows={channel === "email" ? 8 : 4}
                />
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-mute mr-1 text-xs">Insert</span>
                  {usableFields.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => insertField(f.key)}
                      className="border-line hover:bg-soft h-7 rounded-full border px-2.5 text-xs font-semibold"
                      title={`Insert ${f.label}, filled in for each person`}
                    >
                      + {f.key === "contact_first_name" ? "First name" : f.label}
                    </button>
                  ))}
                  <span
                    id="compose-count"
                    className={cn(
                      "text-mute ml-auto text-xs tabular-nums",
                      body.length > BODY_MAX[channel] && "text-danger",
                    )}
                  >
                    {body.length.toLocaleString("en-GB")} /{" "}
                    {BODY_MAX[channel].toLocaleString("en-GB")}
                  </span>
                </div>
              </div>

              {!play && draftState === "idle" && (
                <p className="text-mute text-xs">
                  Type what the message is for, for example &quot;invite them to our open day&quot;,
                  then ask Brutus to write it.
                </p>
              )}

              {body.includes("{{meeting_link}}") && (
                <label className="flex flex-col gap-1.5">
                  <span className="text-[13px] font-semibold">Link</span>
                  <input
                    type="url"
                    value={meetingLink}
                    onChange={(e) => setMeetingLink(e.target.value)}
                    placeholder="https://… booking page, form or offer"
                    className={field}
                  />
                </label>
              )}

              {notes.length > 0 && (
                <ul aria-label="Message check" className="flex flex-col gap-1">
                  {notes.map((n) => (
                    <li
                      key={n.text}
                      className={cn(
                        "rounded-xl px-3 py-1.5 text-xs",
                        n.level === "warn" ? "bg-soft text-ink" : "text-mute",
                      )}
                    >
                      {n.text}
                    </li>
                  ))}
                </ul>
              )}

              {ownLoading && (
                <p className="text-mute flex items-center gap-2 text-xs">
                  <Sparkles aria-hidden className="size-3.5 animate-pulse" />
                  Brutus is checking who needs a message of their own…
                </p>
              )}
              {ownPicked.length > 0 && (
                <section aria-labelledby="own-h" className="flex flex-col gap-2">
                  <h3 id="own-h" className="mt-1 text-[13px] font-semibold">
                    Written just for them
                  </h3>
                  {ownPicked.map((o) => (
                    <OwnCard
                      key={o.id}
                      draft={o}
                      needsSubject={needsSubject}
                      subjectLabel={subjectLabel}
                      subjectMax={subjectMax}
                      onChange={(next) =>
                        setOwn((list) => list.map((x) => (x.id === o.id ? next : x)))
                      }
                      onDrop={() => setOwn((list) => list.filter((x) => x.id !== o.id))}
                    />
                  ))}
                </section>
              )}
            </>
          )}

          <div className="border-line flex flex-col rounded-2xl border">
            <OptionRow
              icon={Clock}
              label="When"
              value={
                when === "NOW"
                  ? "Now"
                  : when === "BEST_TIME"
                    ? "Best time, next working day"
                    : scheduledAt
                      ? new Date(scheduledAt).toLocaleString("en-GB", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })
                      : "Pick a time"
              }
              open={openRow === "when"}
              onToggle={() => setOpenRow((r) => (r === "when" ? null : "when"))}
            >
              <div role="radiogroup" aria-label="When" className="flex flex-wrap gap-1.5">
                {(
                  [
                    ["NOW", "Now"],
                    ["BEST_TIME", "Best time"],
                    ["SCHEDULED", "Pick a time"],
                  ] as const
                ).map(([v, label]) => (
                  <button
                    key={v}
                    type="button"
                    role="radio"
                    aria-checked={when === v}
                    onClick={() => setWhen(v)}
                    className={cn(
                      "h-8 rounded-full border px-3 text-xs font-semibold transition-colors",
                      when === v ? "bg-ink text-shell border-ink" : "border-line hover:bg-soft",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {when === "SCHEDULED" && (
                <input
                  type="datetime-local"
                  aria-label="Send at"
                  value={scheduledAt}
                  onChange={(e) => setScheduledAt(e.target.value)}
                  className={field}
                />
              )}
              <span className="text-mute text-xs">
                {when === "BEST_TIME"
                  ? "Goes at the hour your customers answer most, on the next working day."
                  : "Nothing goes out at night or at the weekend: those sends wait for the next working morning."}
              </span>
            </OptionRow>
            {audience === "contacts" && materials.length > 0 && (
              <OptionRow
                icon={Paperclip}
                label="Attachment"
                value={materials.find((m) => m.id === materialId)?.title ?? "None"}
                open={openRow === "attach"}
                onToggle={() => setOpenRow((r) => (r === "attach" ? null : "attach"))}
              >
                <select
                  aria-label="Add a library item"
                  value={materialId}
                  onChange={(e) => setMaterialId(e.target.value)}
                  className={field}
                >
                  <option value="">None</option>
                  {materials.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title}
                    </option>
                  ))}
                </select>
                <span className="text-mute text-xs">
                  Each person gets their own link, so you can see who opened it.
                </span>
              </OptionRow>
            )}
            <OptionRow
              icon={FlaskConical}
              label="A/B test"
              value={abOn ? "On, half get version B" : "Off"}
              open={openRow === "ab"}
              onToggle={() => setOpenRow((r) => (r === "ab" ? null : "ab"))}
            >
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={abOn}
                  onChange={(e) => setAbOn(e.target.checked)}
                  className="accent-ink size-4"
                />
                Test a second version of the shared message
              </label>
              {abOn && (
                <>
                  <p className="text-mute text-xs">
                    Half the people on the shared message get version B. The Campaigns tab shows
                    which one got more replies.
                  </p>
                  {needsSubject && (
                    <input
                      aria-label={`${subjectLabel} B`}
                      value={subjectB}
                      maxLength={subjectMax}
                      onChange={(e) => setSubjectB(e.target.value)}
                      placeholder={`${subjectLabel} B (blank uses version A's)`}
                      className={field}
                    />
                  )}
                  <textarea
                    aria-label="Message B"
                    value={bodyB}
                    rows={4}
                    onChange={(e) => setBodyB(e.target.value)}
                    className={cn(field, "resize-y")}
                  />
                </>
              )}
            </OptionRow>
            {preview && draftState !== "loading" && (
              <OptionRow
                icon={Eye}
                label="Preview"
                value={preview.name || "The first person"}
                open={openRow === "preview"}
                onToggle={() => setOpenRow((r) => (r === "preview" ? null : "preview"))}
              >
                {preview.subject && channel !== "sms" && (
                  <p className="text-sm font-semibold">{preview.subject}</p>
                )}
                <p className="text-sm whitespace-pre-wrap">{preview.body}</p>
              </OptionRow>
            )}
          </div>

          {error && (
            <p role="alert" className="text-danger text-sm">
              {error}
            </p>
          )}
          <div className="bg-card border-line sticky -bottom-5 z-10 -mx-6 -mb-5 flex flex-wrap items-center justify-end gap-2 border-t px-6 py-4">
            {ownPicked.length > 0 && draftState !== "loading" && (
              <span className="text-mute mr-auto text-xs">
                {sharedCount} shared · {ownPicked.length} written for them
              </span>
            )}
            <AppButton
              type="button"
              variant="secondary"
              icon={ArrowLeft}
              onClick={() => setStep("recipients")}
            >
              Back
            </AppButton>
            <AppButton
              type="submit"
              icon={Send}
              loading={sending}
              disabled={draftState === "loading" || ownLoading}
            >
              {when === "NOW"
                ? `Send to ${picked.size} ${picked.size === 1 ? "person" : "people"}`
                : `Schedule for ${picked.size}`}
            </AppButton>
          </div>
        </form>
      )}

      {step === "done" && outcome && (
        <div className="flex flex-col gap-3">
          <p className="text-sm" role="status">
            {outcome.status === "PENDING_APPROVAL" ? (
              <>
                This campaign is big enough to need a second person&apos;s approval. A manager or
                admin can approve it in the Campaigns tab; it sends then.
              </>
            ) : outcome.status === "SCHEDULED" ? (
              <>
                Scheduled for{" "}
                <strong>
                  {outcome.scheduledAt
                    ? new Date(outcome.scheduledAt).toLocaleString("en-GB", {
                        weekday: "short",
                        day: "numeric",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })
                    : "later"}
                </strong>
                .
              </>
            ) : (
              <>
                <strong>{outcome.sent}</strong> sent
                {outcome.failed > 0 && (
                  <>
                    , <strong>{outcome.failed}</strong> failed
                  </>
                )}
                {outcome.queued > 0 && (
                  <>
                    , <strong>{outcome.queued}</strong> queued for later today&apos;s limit
                  </>
                )}
              </>
            )}
            {outcome.skipped > 0 && (
              <>
                {" "}
                <strong>{outcome.skipped}</strong> held back.
              </>
            )}
          </p>
          {outcome.results.some((r) => r.status === "FAILED" || r.status === "SKIPPED") && (
            <ul aria-label="Not sent" className="flex flex-col gap-1 text-sm">
              {outcome.results
                .filter((r) => r.status === "FAILED" || r.status === "SKIPPED")
                .map((r) => (
                  <li key={r.id} className="bg-soft rounded-2xl px-3.5 py-2">
                    <span className="font-semibold">{r.name || names.get(r.id) || "Someone"}</span>
                    <span className="text-mute block text-xs">
                      {r.status === "FAILED" ? "Failed" : "Held back"}: {r.reason}
                    </span>
                  </li>
                ))}
            </ul>
          )}
          {outcome.sent + outcome.queued > 0 && <FollowUpOffer campaignId={outcome.campaignId} />}
          <p className="text-mute text-xs">
            {audience === "contacts"
              ? "Each message is in its conversation here and on the account timeline."
              : "Each message is on the lead's conversation in Leads; new leads are now Contacted."}
          </p>
          <div className="flex justify-between gap-2">
            <Link
              href="/campaigns"
              className="text-mute hover:text-ink self-center text-sm font-semibold underline"
            >
              See results in Campaigns
            </Link>
            <AppButton onClick={onClose}>Done</AppButton>
          </div>
        </div>
      )}
    </DockedDrawer>
  );
}

function ChannelPicker({
  channel,
  onChange,
}: {
  channel: MessageChannel;
  onChange: (c: MessageChannel) => void;
}) {
  return (
    <div role="radiogroup" aria-label="Channel" className="flex flex-wrap gap-1.5">
      {MESSAGE_CHANNELS.map((c) => {
        const Icon = CHANNEL_ICON[c];
        const on = c === channel;
        return (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(c)}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-full border px-3.5 text-sm font-semibold transition-colors",
              on ? "bg-ink text-shell border-ink" : "border-line hover:bg-soft",
            )}
          >
            <Icon aria-hidden className="size-4" />
            {CHANNEL_LABEL[c]}
          </button>
        );
      })}
    </div>
  );
}

function FilterChips<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: { value: T; label: string }[];
  onChange: (v: T | null) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[13px] font-semibold" id={`chips-${label}`}>
        {label}
      </span>
      <div role="radiogroup" aria-labelledby={`chips-${label}`} className="flex flex-wrap gap-1.5">
        {[{ value: null, label: "All" } as { value: T | null; label: string }, ...options].map(
          (o) => (
            <button
              key={o.value ?? "all"}
              type="button"
              role="radio"
              aria-checked={value === o.value}
              onClick={() => onChange(o.value)}
              className={cn(
                "h-8 rounded-full border px-3 text-xs font-semibold transition-colors",
                value === o.value ? "bg-ink text-shell border-ink" : "border-line hover:bg-soft",
              )}
            >
              {o.label}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

const FOLLOW_UP_DAYS = [2, 3, 5] as const;

/** After a send: one click for a follow-up task on everyone who has not replied by then. */
function FollowUpOffer({ campaignId }: { campaignId: string }) {
  const [busy, start] = useTransition();
  const [done, setDone] = useState<number | null>(null);
  if (done !== null)
    return (
      <p className="text-sm" role="status">
        {done
          ? `${done} follow-up ${done === 1 ? "task" : "tasks"} added to your list.`
          : "Nobody to follow up."}
      </p>
    );
  return (
    <div className="bg-soft flex flex-wrap items-center gap-2 rounded-2xl px-3.5 py-2.5 text-sm">
      <span className="mr-auto font-semibold">Remind me to follow up if they don&apos;t reply</span>
      {FOLLOW_UP_DAYS.map((d) => (
        <AppButton
          key={d}
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() =>
            start(async () => {
              const res = await followUpTasksAction(campaignId, d);
              if (res.ok) setDone(res.data.created);
              else notify.error(res.error.message);
            })
          }
        >
          In {d} days
        </AppButton>
      ))}
    </div>
  );
}

/** Brutus at the top of the message step: what it did, tone and language, and redraft. */
function BrutusBar({
  state,
  hasPlay,
  people,
  ownCount,
  ownLoading,
  tone,
  language,
  onTone,
  onLanguage,
  onDraft,
  templates,
}: {
  state: "idle" | "loading" | "ai" | "standard";
  hasPlay: boolean;
  people: number;
  ownCount: number;
  ownLoading: boolean;
  tone: Tone;
  language: Language;
  onTone: (t: Tone) => void;
  onLanguage: (l: Language) => void;
  onDraft: () => void;
  templates: React.ReactNode;
}) {
  const many = people === 1 ? "this person" : `your ${people} people`;
  const text =
    state === "loading" ? (
      <>
        <b>Brutus is writing for {many}…</b> reading their accounts, support cases and replies.
      </>
    ) : state === "ai" && ownLoading ? (
      <>
        <b>Brutus drafted this for {many}.</b> Now checking who needs a message of their own.
      </>
    ) : state === "ai" ? (
      ownCount > 0 ? (
        <>
          <b>Brutus drafted this for {many}.</b> {people - ownCount} get this message, {ownCount}{" "}
          get their own because of what is happening on their account.
        </>
      ) : (
        <>
          <b>Brutus drafted this for {many}.</b> Nobody needs a message of their own. Read it before
          sending.
        </>
      )
    ) : state === "standard" ? (
      <>
        <b>Brutus is not available right now.</b> This is the standard message, the same for
        everyone. Edit it or try again.
      </>
    ) : hasPlay ? (
      <>
        <b>Brutus</b> writes this campaign for you.
      </>
    ) : (
      <>
        <b>Brutus</b> writes it from what you type below.
      </>
    );
  return (
    <div
      role="status"
      aria-live="polite"
      className="bg-soft flex flex-wrap items-center gap-2.5 rounded-[18px] p-2.5 pl-3"
    >
      <span
        aria-hidden
        className="bg-ink text-signal grid size-[30px] flex-none place-items-center rounded-full"
      >
        {state === "standard" ? (
          <AlertCircle className="size-4" />
        ) : (
          <Sparkles className={cn("size-4", state === "loading" && "animate-pulse")} />
        )}
      </span>
      <p className="min-w-[180px] flex-1 text-[13px] leading-snug">{text}</p>
      {state !== "loading" && (
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label="Tone"
            value={tone}
            onChange={(e) => onTone(e.target.value as Tone)}
            className="bg-card h-[30px] rounded-full px-2.5 text-xs font-semibold"
          >
            {TONES.map((t) => (
              <option key={t} value={t}>
                {TONE_LABEL[t]}
              </option>
            ))}
          </select>
          <select
            aria-label="Language"
            value={language}
            onChange={(e) => onLanguage(e.target.value as Language)}
            className="bg-card h-[30px] rounded-full px-2.5 text-xs font-semibold"
          >
            {LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {LANGUAGE_LABEL[l]}
              </option>
            ))}
          </select>
          {templates}
          <AppButton
            type="button"
            size="sm"
            variant={state === "idle" ? "primary" : "secondary"}
            icon={state === "idle" ? Sparkles : RefreshCw}
            onClick={onDraft}
          >
            {state === "idle"
              ? "Write with Brutus"
              : state === "standard"
                ? "Try again"
                : "Redraft"}
          </AppButton>
        </div>
      )}
    </div>
  );
}

/** One person's own message: why, and the text to edit or drop. */
function OwnCard({
  draft,
  needsSubject,
  subjectLabel,
  subjectMax,
  onChange,
  onDrop,
}: {
  draft: OwnDraft;
  needsSubject: boolean;
  subjectLabel: string;
  subjectMax: number;
  onChange: (d: OwnDraft) => void;
  onDrop: () => void;
}) {
  const [open, setOpen] = useState(false);
  const initials = draft.name
    .split(/\s+/)
    .map((w) => w[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  return (
    <div className="border-line rounded-[20px] border">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2.5 px-3.5 py-3 text-left"
      >
        <span
          aria-hidden
          className="bg-soft grid size-[30px] flex-none place-items-center rounded-full text-xs font-bold"
        >
          {initials}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">
            {draft.name} · {draft.company}
          </span>
          <span className="text-mute block text-xs leading-snug">{draft.reason}</span>
        </span>
        <span className="bg-signal text-signal-fg hidden flex-none rounded-full px-2 py-0.5 text-xs font-bold sm:inline">
          Own message
        </span>
        <ChevronDown
          aria-hidden
          className={cn("size-4 flex-none transition-transform", open && "rotate-180")}
        />
      </button>
      {open && (
        <div className="border-line flex flex-col gap-2 border-t px-3.5 py-3">
          {needsSubject && (
            <FieldEditor
              singleLine
              aria-label={`${subjectLabel} for ${draft.name}`}
              value={draft.subject}
              maxLength={subjectMax}
              onChange={(subject) => onChange({ ...draft, subject })}
            />
          )}
          <FieldEditor
            aria-label={`Message for ${draft.name}`}
            value={draft.body}
            onChange={(body) => onChange({ ...draft, body })}
            minRows={5}
          />
          <button
            type="button"
            onClick={onDrop}
            className="bg-soft hover:bg-line self-start rounded-full px-3 py-1.5 text-xs font-semibold"
          >
            Send them the shared message instead
          </button>
        </div>
      )}
    </div>
  );
}

/** A folded setting: label and current value; opens in place. */
function OptionRow({
  icon: Icon,
  label,
  value,
  open,
  onToggle,
  children,
}: {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  label: string;
  value: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="border-line border-b last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center gap-2.5 px-3.5 py-3 text-left text-sm"
      >
        <Icon aria-hidden className="size-4" />
        <span className="font-medium">{label}</span>
        <span className="text-mute ml-auto truncate text-[13px]">{value}</span>
        <ChevronDown
          aria-hidden
          className={cn("text-mute size-4 flex-none transition-transform", open && "rotate-180")}
        />
      </button>
      {open && <div className="flex flex-col gap-2 px-3.5 pb-3.5">{children}</div>}
    </div>
  );
}
