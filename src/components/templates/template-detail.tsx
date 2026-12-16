"use client";

import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Hourglass,
  Pause,
  Pencil,
  Play,
  Send,
  Undo2,
  type LucideIcon,
} from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { replyRate, type Viewer } from "@/modules/templates/service";
import { CHANNEL_LABEL, type LibraryTemplate, type PreviewPerson } from "@/modules/templates/types";
import { waProblems } from "@/modules/templates/whatsapp";

import { MetaPill, SoftPill, StatusControl, UsedIn } from "./template-bits";
import {
  MessagePreview,
  PreviewControls,
  PreviewNotes,
  type PreviewMode,
} from "./template-preview";
import type { TemplateWords } from "./template-words";

export const LANGUAGE_NAME: Record<string, string> = { en: "English", bem: "Bemba", nya: "Nyanja" };

/** A note at the top of the detail: what is waiting, and the button that moves it on. */
function Box({
  icon: Icon,
  title,
  children,
  actions,
  bad = false,
}: {
  icon: LucideIcon;
  title: string;
  children: React.ReactNode;
  actions?: React.ReactNode;
  bad?: boolean;
}) {
  return (
    <div
      className={cn(
        "text-mute flex flex-wrap items-start gap-3 rounded-[18px] px-3.5 py-3 text-xs leading-snug",
        bad ? "bg-danger/10" : "bg-soft",
      )}
    >
      <Icon
        aria-hidden
        className={cn("mt-0.5 size-4 shrink-0", bad ? "text-danger" : "text-ink")}
      />
      <div className="min-w-0 flex-[1_1_220px]">
        <b className={cn("block text-sm font-semibold", bad ? "text-danger" : "text-ink")}>
          {title}
        </b>
        {children}
      </div>
      {actions && <div className="flex flex-wrap gap-1.5 self-center">{actions}</div>}
    </div>
  );
}

/**
 * A template opened from the list: what needs doing, the message filled in for a real record,
 * its details and where it is used.
 */
export function TemplateDetail({
  t,
  words,
  viewer,
  people,
  personKey,
  onPerson,
  mode,
  onMode,
  busy,
  onToggle,
  onDecide,
  onToMeta,
  onEdit,
}: {
  t: LibraryTemplate;
  words: TemplateWords;
  viewer: Viewer;
  people: readonly PreviewPerson[];
  personKey: string;
  onPerson: (key: string) => void;
  mode: PreviewMode;
  onMode: (m: PreviewMode) => void;
  busy: boolean;
  onToggle: () => void;
  onDecide: (approve: boolean) => void;
  onToMeta: () => void;
  onEdit: () => void;
}) {
  const fmt = useFormat();
  const person = people.find((p) => p.key === personKey) ?? people[0]!;
  const wa = t.channel === "WHATSAPP";
  const rate = replyRate(t.stats);
  const writer = t.writer ? `${t.writer.name} (${t.writer.role})` : "a colleague";
  const problems = wa ? waProblems(t) : [];
  const small = { size: "sm" as const, variant: "tertiary" as const, disabled: busy };

  const details: [string, string][] = [
    ["Channel", CHANNEL_LABEL[t.channel]],
    ["Offer it at", words.stageName(t.stageKey) ?? "Any stage"],
    ["Campaign", words.playName(t.purpose) ?? "Any campaign"],
    ["Language", LANGUAGE_NAME[t.language] ?? t.language],
  ];
  if (wa)
    details.push([
      "Category",
      t.waCategory === "UTILITY"
        ? "Utility"
        : t.waCategory === "MARKETING"
          ? "Marketing"
          : "Not picked",
    ]);
  details.push(
    [
      "Replies",
      rate === null
        ? "Not sent in a campaign yet"
        : `${rate}%, ${t.stats.replied} of ${t.stats.sent.toLocaleString("en-GB")} campaign sends`,
    ],
    [
      "Last changed",
      `${fmt.date(t.updatedAt, { year: true })}${t.changedBy ? ` by ${t.changedBy}` : ""}`,
    ],
  );

  return (
    <>
      <div className="-mt-1 flex flex-wrap items-center gap-1.5">
        <StatusControl t={t} canManage={viewer.canManage} onToggle={onToggle} className="bg-soft" />
        {wa && <MetaPill status={t.waStatus} />}
        {t.language !== "en" && <SoftPill>{LANGUAGE_NAME[t.language] ?? t.language}</SoftPill>}
      </div>

      {(t.approval === "PENDING" || t.approval === "DRAFT") && (
        <Box
          icon={Hourglass}
          title={viewer.canApprove ? "Waiting for your approval" : "Waiting for approval"}
          actions={
            viewer.canApprove && (
              <>
                <AppButton {...small} icon={Undo2} onClick={() => onDecide(false)}>
                  Send back
                </AppButton>
                <AppButton {...small} icon={Check} onClick={() => onDecide(true)}>
                  Approve
                </AppButton>
              </>
            )
          }
        >
          Written by {writer} on {fmt.date(t.updatedAt, { year: true })}. Reps do not see it until
          it is approved.
        </Box>
      )}
      {t.approval === "REJECTED" && (
        <Box
          icon={Undo2}
          title={`Sent back${t.writer ? ` to ${t.writer.name}` : ""}`}
          actions={
            viewer.canApprove && (
              <AppButton {...small} icon={Check} onClick={() => onDecide(true)}>
                Approve after all
              </AppButton>
            )
          }
        >
          Reps do not see it. Once it is changed, it comes back here for approval.
        </Box>
      )}
      {t.approval === "APPROVED" && !t.active && (
        <Box
          icon={Pause}
          title="Switched off"
          actions={
            viewer.canManage && (
              <AppButton {...small} icon={Play} onClick={onToggle}>
                Switch on
              </AppButton>
            )
          }
        >
          Reps do not see it when they write a message. It is kept for later.
        </Box>
      )}
      {wa && t.waStatus === "APPROVED" && (
        <Box icon={CheckCircle2} title="Meta approved it">
          It can start a WhatsApp conversation, including with people who have not written in the
          last 24 hours.
        </Box>
      )}
      {wa && t.waStatus === "PENDING" && (
        <Box icon={Hourglass} title="Meta is reviewing it">
          {t.waSubmittedAt ? `Sent ${fmt.dateTime(t.waSubmittedAt)}. ` : ""}Until Meta approves it,
          it can only reply to someone who wrote in the last 24 hours.
        </Box>
      )}
      {wa && t.waStatus === "REJECTED" && (
        <Box
          bad
          icon={AlertTriangle}
          title="Rejected by Meta"
          actions={
            viewer.canManage && (
              <>
                <AppButton {...small} icon={Pencil} onClick={onEdit}>
                  Edit
                </AppButton>
                <AppButton {...small} icon={Send} onClick={onToMeta}>
                  Send again
                </AppButton>
              </>
            )
          }
        >
          {t.waReason ?? "Meta gave no reason."}
        </Box>
      )}
      {wa && t.waStatus === "NOT_SUBMITTED" && (
        <Box
          icon={Send}
          title="Not sent to Meta yet"
          actions={
            viewer.canManage &&
            (problems.length ? (
              <AppButton {...small} icon={Pencil} onClick={onEdit}>
                Fix it
              </AppButton>
            ) : (
              <AppButton {...small} icon={Send} onClick={onToMeta}>
                Send to Meta
              </AppButton>
            ))
          }
        >
          {t.waReason
            ? t.waReason
            : problems.length
              ? `Fix this first: ${problems[0]}`
              : "Only a template Meta approved can start a WhatsApp conversation."}
        </Box>
      )}

      <div className="@container">
        <div className="grid items-start gap-4 @min-[700px]:grid-cols-[minmax(0,1fr)_300px]">
          <section aria-label="Preview" className="min-w-0">
            <PreviewControls
              people={people}
              personKey={person.key}
              onPerson={onPerson}
              mode={mode}
              onMode={onMode}
              words={words}
            />
            <MessagePreview t={t} person={person} labels={words.labels} mode={mode} />
            <PreviewNotes t={t} person={person} labels={words.labels} />
          </section>
          <section aria-labelledby="tpl-details" className="bg-soft rounded-[18px] px-4 py-3.5">
            <h3 id="tpl-details" className="mb-2.5 text-sm font-semibold">
              Details
            </h3>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 gap-y-[7px] text-xs">
              {details.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-mute">{k}</dt>
                  <dd className="break-words">{v}</dd>
                </div>
              ))}
            </dl>
            <UsedIn t={t} />
          </section>
        </div>
      </div>
    </>
  );
}
