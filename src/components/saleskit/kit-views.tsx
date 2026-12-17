"use client";

// The sales kit's read views (page review, 16 Dec 2026): a battlecard, an answer, discovery
// questions and a material, as a deal's Sales kit tab and the Kit library open them, and the
// rows both lists use.

import Link from "next/link";
import {
  Briefcase,
  Copy,
  Download,
  Eye,
  Info,
  Pencil,
  RotateCcw,
  Send,
  Trash2,
  Trophy,
  X,
} from "lucide-react";

import { useVocabulary, useWord } from "@/components/industry/industry-provider";
import { StageName } from "@/components/pipeline/stage-settings";
import { useSectors } from "@/components/sectors/sectors-provider";
import { AppButton } from "@/components/shared/app-button";
import { useFormat } from "@/components/shared/organisation-locale";
import { GradeBadge } from "@/components/shared/pills";
import { cn } from "@/lib/utils";
import type { Battlecard } from "@/modules/competitors/types";
import { KIND_LABEL } from "@/modules/materials/service";
import type { MaterialRow } from "@/modules/materials/types";
import type { GuideView, ObjectionView } from "@/modules/playbook/types";
import { battlecardText, bulletLines, guideText } from "@/modules/saleskit/service";
import type { BattlecardDeal, KitRecord } from "@/modules/saleskit/types";
import { sizeLabel } from "@/modules/files/service";
import { sectorName } from "@/modules/sectors/service";

import {
  Bullets,
  CardButton,
  ForPills,
  KindIcon,
  KitMenu,
  KitMenuItem,
  KitMenuSeparator,
  Label,
  MoreButton,
  copyText,
} from "./kit-ui";

const pct = (won: number, closed: number) => (closed ? Math.round((won / closed) * 100) : 0);

/** "Won 3 of 5 against them", with a bar; or that there is no record yet. */
export function WinLine({ record }: { record: KitRecord }) {
  const w = useWord();
  if (!record.met) {
    return (
      <p className="text-mute text-[13.5px]">
        No closed {w("deal", { plural: true, lower: true })} against them yet
      </p>
    );
  }
  const p = pct(record.won, record.met);
  return (
    <div className="flex items-center gap-2.5 text-[13.5px]">
      <span>
        <b className="font-semibold">
          Won {record.won} of {record.met}
        </b>{" "}
        against them
      </span>
      <span
        role="img"
        aria-label={`${p}% won`}
        className="bg-card h-2 min-w-10 flex-1 overflow-hidden rounded-full"
      >
        <span className="bg-ink block h-full rounded-full" style={{ width: `${p}%` }} />
      </span>
      <b className="font-semibold tabular-nums">{p}%</b>
    </div>
  );
}

/** The short record line under a competitor's name in a deal. */
export function recordLine(record: KitRecord, deals: string): string {
  if (!record.met) return `No closed ${deals} against them yet`;
  const lost = record.met - record.won;
  const reason = lost && record.topLossReason ? record.topLossReason.reason.toLowerCase() : null;
  return `Won ${record.won} of ${record.met} against them${reason ? `, most lost on ${reason}` : ""}`;
}

/** How we win, where they are strong and weak, and what to ask: the heart of a battlecard. */
export function BattlecardBody({ card, onSoft = true }: { card: Battlecard; onSoft?: boolean }) {
  const questions = bulletLines(card.questions);
  return (
    <>
      {card.positioning.trim() && (
        <div
          className={cn(
            "rounded-2xl px-3.5 py-2.5 text-[14.5px] leading-normal",
            onSoft ? "bg-card" : "bg-soft",
          )}
        >
          <Label>How we win</Label>
          {card.positioning}
        </div>
      )}
      <div className="grid gap-3.5 sm:grid-cols-2">
        <div>
          <Label>They win on</Label>
          <Bullets text={card.strengths} />
        </div>
        <div>
          <Label>They lose on</Label>
          <Bullets text={card.weaknesses} />
        </div>
      </div>
      {questions.length > 0 && (
        <div>
          <Label>Ask the buyer</Label>
          <Bullets text={card.questions} />
        </div>
      )}
    </>
  );
}

/** A view's buttons: the reversible or destructive one on the left, the main one on the right. */
export function ViewActions({ left, children }: { left?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="border-line mt-2 flex flex-wrap items-center gap-2.5 border-t pt-4">
      {left}
      <span className="flex flex-1 flex-wrap justify-end gap-2.5">{children}</span>
    </div>
  );
}

/** A full battlecard: the card, our record against them and the open deals that name them. */
export function BattlecardView({
  card,
  record,
  openDeals,
  canEdit,
  onEdit,
  onActive,
}: {
  card: Battlecard;
  record: KitRecord;
  /** Null while they load. */
  openDeals: BattlecardDeal[] | null;
  canEdit: boolean;
  onEdit: () => void;
  onActive: (active: boolean) => void;
}) {
  const w = useWord();
  const fmt = useFormat();
  const { names } = useSectors();
  const questions = bulletLines(card.questions);
  const lost = record.met - record.won;
  const deals = w("deal", { plural: true, lower: true });
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap gap-1.5">
        <span className="bg-soft inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium">
          <Briefcase aria-hidden className="size-4" />
          In {card.openDeals}{" "}
          {card.openDeals === 1 ? w("deal", { lower: true }) : deals}
        </span>
        {record.met > 0 && (
          <span className="bg-soft inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium">
            <Trophy aria-hidden className="size-4" />
            Won {record.won} of {record.met} · {pct(record.won, record.met)}%
          </span>
        )}
      </div>
      {card.positioning.trim() && (
        <div>
          <Label>How we win</Label>
          <p className="bg-soft rounded-2xl px-4 py-3 text-[15px] leading-normal">
            {card.positioning}
          </p>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label>They win on</Label>
          <Bullets text={card.strengths} />
        </div>
        <div>
          <Label>They lose on</Label>
          <Bullets text={card.weaknesses} />
        </div>
      </div>
      {questions.length > 0 && (
        <section aria-label="Ask the buyer" className="flex flex-col gap-2">
          <div className="flex items-center gap-2">
            <h3 className="flex-1 text-base font-semibold">Ask the buyer</h3>
            <AppButton
              size="sm"
              variant="ghost"
              icon={Copy}
              onClick={() => copyText(guideText(questions), "Questions copied")}
            >
              Copy questions
            </AppButton>
          </div>
          <NumberedQuestions questions={questions} />
        </section>
      )}
      {record.met > 0 && (
        <section aria-label="Record against them" className="flex flex-col gap-2">
          <div className="flex flex-wrap items-baseline gap-2">
            <h3 className="flex-1 text-base font-semibold">Record against them</h3>
            <span className="text-mute text-xs">Closed {deals}, last 12 months</span>
          </div>
          {record.bySector.map((s) => (
            <div
              key={s.sector}
              className="grid grid-cols-[minmax(0,120px)_minmax(0,1fr)_auto] items-center gap-3 text-[13.5px]"
            >
              <span className="truncate">{sectorName(names, s.sector)}</span>
              <span
                role="img"
                aria-label={`${pct(s.won, s.closed)}% won`}
                className="bg-soft h-2 overflow-hidden rounded-full"
              >
                <span
                  className="bg-ink block h-full rounded-full"
                  style={{ width: `${pct(s.won, s.closed)}%` }}
                />
              </span>
              <span className="tabular-nums">
                Won {s.won} of {s.closed}
              </span>
            </div>
          ))}
          {record.topLossReason && lost > 0 && (
            <p className="text-mute text-[13px]">
              Most lost on{" "}
              <b className="text-ink font-semibold">{record.topLossReason.reason.toLowerCase()}</b>:{" "}
              {record.topLossReason.count} of {lost} {lost === 1 ? "loss" : "losses"}.
            </p>
          )}
        </section>
      )}
      <section aria-label={`Open ${deals} with them`} className="flex flex-col gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-base font-semibold">Open {deals} with them</h3>
          {openDeals && openDeals.length > 0 && (
            <span className="bg-soft rounded-full px-2 py-0.5 text-xs font-semibold">
              {openDeals.length}
            </span>
          )}
        </div>
        {openDeals === null ? (
          <div className="bg-soft h-14 animate-pulse rounded-2xl" aria-label="Loading" />
        ) : openDeals.length === 0 ? (
          <p className="text-mute text-[13.5px]">None open right now.</p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {openDeals.map((d) => (
              <li key={d.id}>
                <Link
                  href={`/pipeline?open=${encodeURIComponent(d.id)}`}
                  className="bg-soft hover:bg-line flex items-center gap-3 rounded-2xl px-3.5 py-2.5 transition-colors"
                >
                  <span className="min-w-0 flex-1">
                    <b className="block truncate text-sm font-semibold">
                      {d.accountName} - {d.name}
                    </b>
                    <small className="text-mute block truncate text-xs">
                      <StageName stage={d.stage} /> · {d.owner}
                    </small>
                  </span>
                  <span className="text-sm font-semibold tabular-nums">
                    {fmt.valueCompact(d.amount)}
                  </span>
                  <GradeBadge grade={d.grade} score={d.score} />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
      <ViewActions
        left={
          canEdit ? (
            card.active ? (
              <AppButton variant="ghost" icon={X} onClick={() => onActive(false)}>
                Retire
              </AppButton>
            ) : (
              <AppButton variant="ghost" icon={RotateCcw} onClick={() => onActive(true)}>
                Restore
              </AppButton>
            )
          ) : undefined
        }
      >
        <AppButton
          variant="tertiary"
          icon={Copy}
          onClick={() => copyText(battlecardText(card), "Battlecard copied")}
        >
          Copy as text
        </AppButton>
        {canEdit && (
          <AppButton icon={Pencil} onClick={onEdit}>
            Edit battlecard
          </AppButton>
        )}
      </ViewActions>
    </div>
  );
}

function NumberedQuestions({
  questions,
  copy = false,
}: {
  questions: readonly string[];
  copy?: boolean;
}) {
  return (
    <ol className="flex flex-col gap-1.5">
      {questions.map((q, i) => (
        <li
          key={i}
          className="bg-soft flex min-h-12 items-center gap-2.5 rounded-[14px] py-2 pr-2 pl-3.5 text-sm"
        >
          <span className="text-mute w-[18px] shrink-0 font-bold">{i + 1}</span>
          <span className="min-w-0 flex-1">{q}</span>
          {copy && (
            <button
              type="button"
              aria-label={`Copy question ${i + 1}`}
              title="Copy"
              onClick={() => copyText(q, "Question copied")}
              className="hover:bg-card grid size-[34px] shrink-0 place-items-center rounded-full"
            >
              <Copy aria-hidden className="size-4" />
            </button>
          )}
        </li>
      ))}
    </ol>
  );
}

/** Where an answer shows, in words. */
function forText(
  o: Pick<ObjectionView, "productName" | "sector">,
  deal: string,
  deals: string,
  sector: string | null,
): string {
  if (!o.productName && !o.sector) return `It shows in every ${deal}.`;
  return `It shows in ${deals}${o.productName ? ` for ${o.productName}` : ""}${sector ? ` in ${sector}` : ""}.`;
}

/** One approved answer in full, with Copy. */
export function AnswerView({
  objection,
  canEdit,
  onEdit,
  onDelete,
}: {
  objection: ObjectionView;
  canEdit: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const w = useWord();
  const { names } = useSectors();
  return (
    <div className="flex flex-col gap-5">
      <p className="bg-soft rounded-2xl px-4 py-3 text-[15px] leading-normal whitespace-pre-line">
        {objection.answer}
      </p>
      <div className="flex flex-col gap-2">
        <Label>Shows in</Label>
        <div className="bg-soft flex flex-wrap gap-1.5 rounded-2xl p-2">
          <ForPills productName={objection.productName} sector={objection.sector} />
        </div>
        <p className="text-mute text-xs">
          {forText(
            objection,
            w("deal", { lower: true }),
            w("deal", { plural: true, lower: true }),
            objection.sector ? sectorName(names, objection.sector) : null,
          )}
        </p>
      </div>
      <ViewActions
        left={
          canEdit ? (
            <AppButton variant="ghost" icon={Trash2} onClick={onDelete}>
              Delete
            </AppButton>
          ) : undefined
        }
      >
        {canEdit && (
          <AppButton variant="tertiary" icon={Pencil} onClick={onEdit}>
            Edit
          </AppButton>
        )}
        <AppButton icon={Copy} onClick={() => copyText(objection.answer, "Answer copied")}>
          Copy answer
        </AppButton>
      </ViewActions>
    </div>
  );
}

/** One product's discovery questions at one stage. */
export function GuidePanel({
  guide,
  canEdit,
  onEdit,
  onDelete,
}: {
  guide: GuideView;
  canEdit: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const w = useWord();
  return (
    <div className="flex flex-col gap-4">
      <NumberedQuestions questions={guide.questions} copy />
      <p className="text-mute text-xs">
        Shown in every {w("deal", { lower: true })} for {guide.productName} while it is at{" "}
        <StageName stage={guide.stageKey} />, where each answer is noted.
      </p>
      <ViewActions
        left={
          canEdit ? (
            <AppButton variant="ghost" icon={Trash2} onClick={onDelete}>
              Delete
            </AppButton>
          ) : undefined
        }
      >
        <AppButton
          variant="tertiary"
          icon={Copy}
          onClick={() => copyText(guideText(guide.questions), "Questions copied")}
        >
          Copy all
        </AppButton>
        {canEdit && (
          <AppButton icon={Pencil} onClick={onEdit}>
            Edit questions
          </AppButton>
        )}
      </ViewActions>
    </div>
  );
}

/** A material's details: what it is written for and how often it went out. */
export function MaterialView({
  material,
  canEdit,
  onEdit,
  onRetired,
  onSend,
}: {
  material: MaterialRow;
  canEdit: boolean;
  onEdit: () => void;
  onRetired: (retired: boolean) => void;
  /** Only inside a deal, where there is someone to send it to. */
  onSend?: () => void;
}) {
  const w = useWord();
  const { names } = useSectors();
  const roleLabels = useVocabulary().labels.committeeRole;
  const facts: [string, string][] = [
    [w("sector"), material.sector ? sectorName(names, material.sector) : "Any"],
    [w("product", { plural: true }), material.productNames.join(", ") || "Any"],
    ["Written for", material.roles.map((r) => roleLabels[r]).join(", ") || "Anyone"],
    ["Sent", `${material.sentCount} ${material.sentCount === 1 ? "time" : "times"}`],
  ];
  return (
    <div className="flex flex-col gap-5">
      {material.retired && (
        <p className="bg-soft flex items-center gap-2 rounded-2xl px-4 py-3 text-sm">
          <Info aria-hidden className="size-4 shrink-0" />
          Retired: no one is offered it any more. Links already sent still open.
        </p>
      )}
      <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
        {facts.map(([k, v]) => (
          <div key={k} className="bg-soft rounded-2xl px-4 py-3">
            <dt className="text-mute text-xs">{k}</dt>
            <dd className="text-sm font-semibold">{v}</dd>
          </div>
        ))}
      </dl>
      <ViewActions
        left={
          canEdit ? (
            material.retired ? (
              <AppButton variant="ghost" icon={RotateCcw} onClick={() => onRetired(false)}>
                Offer again
              </AppButton>
            ) : (
              <AppButton variant="ghost" icon={X} onClick={() => onRetired(true)}>
                Retire
              </AppButton>
            )
          ) : undefined
        }
      >
        <a
          href={`/materials/${encodeURIComponent(material.id)}/file`}
          className="bg-soft hover:bg-line inline-flex h-11 items-center gap-2 rounded-full px-5 text-sm font-semibold transition-colors"
        >
          <Download aria-hidden className="size-4" />
          Download
        </a>
        {canEdit && (
          <AppButton variant="tertiary" icon={Pencil} onClick={onEdit}>
            Edit
          </AppButton>
        )}
        {onSend && !material.retired && (
          <AppButton icon={Send} onClick={onSend}>
            Send
          </AppButton>
        )}
      </ViewActions>
    </div>
  );
}

/** A material's subtitle: kind, file type and size. */
export function materialMeta(m: MaterialRow): string {
  return `${KIND_LABEL[m.kind]} · ${m.fileType}, ${sizeLabel(m.size)}`;
}

/** One objection and its answer in a list, with Copy answer for everyone. */
export function AnswerRow({
  objection,
  idPrefix,
  onOpen,
  onEdit,
  onDelete,
}: {
  objection: ObjectionView;
  /** Ids for focus to come back to, unique per list. */
  idPrefix: string;
  onOpen: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  return (
    <article
      className="bg-soft hover:bg-line relative grid grid-cols-1 gap-x-4 gap-y-1.5 rounded-2xl py-3.5 pr-3.5 pl-[18px] transition-colors has-[[data-row-main]:focus-visible]:outline-2 has-[[data-row-main]:focus-visible]:outline-offset-[3px] sm:grid-cols-[minmax(0,1fr)_auto]"
      data-kit-answer={objection.id}
    >
      <div className="min-w-0">
        <button
          type="button"
          id={`${idPrefix}-${objection.id}`}
          data-row-main=""
          onClick={onOpen}
          className="text-left text-[15px] leading-snug font-semibold outline-none after:absolute after:inset-0 after:rounded-2xl after:content-['']"
        >
          “{objection.text}”
        </button>
        <p className="text-mute mt-1 line-clamp-2 text-[13.5px] leading-normal">
          {objection.answer}
        </p>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <ForPills productName={objection.productName} sector={objection.sector} />
        </div>
      </div>
      <div className="relative z-[1] flex items-start gap-1.5">
        <CardButton
          icon={Copy}
          aria-label={`Copy the answer to “${objection.text}”`}
          onClick={() => copyText(objection.answer, "Answer copied")}
        >
          Copy answer
        </CardButton>
        {onEdit && onDelete && (
          <KitMenu trigger={<MoreButton label="More for this answer" />}>
            <KitMenuItem icon={Eye} onSelect={onOpen}>
              Open
            </KitMenuItem>
            <KitMenuItem icon={Pencil} onSelect={onEdit}>
              Edit answer
            </KitMenuItem>
            <KitMenuSeparator />
            <KitMenuItem icon={Trash2} danger onSelect={onDelete}>
              Delete
            </KitMenuItem>
          </KitMenu>
        )}
      </div>
    </article>
  );
}

/** One material in the library: kind, who it is for, how often it went out. */
export function MaterialListRow({
  material,
  idPrefix,
  canEdit,
  onOpen,
  onEdit,
  onRetired,
}: {
  material: MaterialRow;
  idPrefix: string;
  canEdit: boolean;
  onOpen: () => void;
  onEdit: () => void;
  onRetired: (retired: boolean) => void;
}) {
  const w = useWord();
  const { names } = useSectors();
  const roleLabels = useVocabulary().labels.committeeRole;
  const forParts = [
    material.sector ? sectorName(names, material.sector) : `Any ${w("sector", { lower: true })}`,
    material.productNames.length
      ? material.productNames.join(", ")
      : `Any ${w("product", { lower: true })}`,
    ...(material.roles.length
      ? [`For ${material.roles.map((r) => roleLabels[r].toLowerCase()).join(", ")}`]
      : []),
  ];
  return (
    <article
      className="bg-soft hover:bg-line relative grid grid-cols-[40px_minmax(0,1fr)] items-center gap-x-3.5 gap-y-2 rounded-2xl py-3 pr-3.5 pl-4 transition-colors has-[[data-row-main]:focus-visible]:outline-2 has-[[data-row-main]:focus-visible]:outline-offset-[3px] lg:grid-cols-[40px_minmax(0,1fr)_200px_auto]"
      data-kit-material={material.id}
    >
      <KindIcon kind={material.kind} />
      <div className="min-w-0">
        <button
          type="button"
          id={`${idPrefix}-${material.id}`}
          data-row-main=""
          onClick={onOpen}
          className="block text-left text-[14.5px] leading-snug font-semibold outline-none after:absolute after:inset-0 after:rounded-2xl after:content-['']"
        >
          {material.title}
        </button>
        <small className="text-mute block text-[12.5px] [overflow-wrap:anywhere]">
          {forParts.join(" · ")} · {material.fileType}, {sizeLabel(material.size)}
        </small>
      </div>
      <span className="text-mute col-start-2 flex items-center gap-2.5 text-[13px] lg:col-start-auto">
        <span className="bg-card text-ink rounded-full px-2.5 py-1 text-xs font-medium">
          {KIND_LABEL[material.kind]}
        </span>
        {material.retired
          ? "Retired"
          : `Sent ${material.sentCount} ${material.sentCount === 1 ? "time" : "times"}`}
      </span>
      <span className="relative z-[1] col-start-2 flex items-center gap-1.5 lg:col-start-auto lg:justify-end">
        <a
          href={`/materials/${encodeURIComponent(material.id)}/file`}
          className="bg-card inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--ink)]"
          aria-label={`Download ${material.title}`}
        >
          <Download aria-hidden className="size-4" />
          Download
        </a>
        {canEdit && (
          <KitMenu trigger={<MoreButton label={`More for ${material.title}`} />}>
            <KitMenuItem icon={Eye} onSelect={onOpen}>
              Details
            </KitMenuItem>
            <KitMenuItem icon={Pencil} onSelect={onEdit}>
              Edit details
            </KitMenuItem>
            <KitMenuSeparator />
            {material.retired ? (
              <KitMenuItem icon={RotateCcw} onSelect={() => onRetired(false)}>
                Offer again
              </KitMenuItem>
            ) : (
              <KitMenuItem icon={X} onSelect={() => onRetired(true)}>
                Retire
              </KitMenuItem>
            )}
          </KitMenu>
        )}
      </span>
    </article>
  );
}
