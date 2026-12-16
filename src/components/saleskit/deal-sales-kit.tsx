"use client";

// A deal's Sales kit tab (page review, 16 Dec 2026, option C "Kit in the deal"): the
// battlecard of each competitor named on it, the discovery questions for its stage, the answers
// for its products and sector, and the materials to send, all matched to the deal. Views and
// forms open in place with Back (Esc goes back too), so the deal stays open around them.

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  BookOpen,
  Check,
  Copy,
  Download,
  Eye,
  FileText,
  Filter,
  Link2,
  ListChecks,
  Pencil,
  Plus,
  Search,
  Send,
  Swords,
  X,
} from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useVocabulary, useWord } from "@/components/industry/industry-provider";
import { useStageConfig } from "@/components/pipeline/stage-settings";
import { useSectors } from "@/components/sectors/sectors-provider";
import { AppButton } from "@/components/shared/app-button";
import { EntityAvatar } from "@/components/shared/entity-avatar";
import { useFormat } from "@/components/shared/organisation-locale";
import { ErrorState } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import {
  setCompetitorActiveAction,
  setDealCompetitorsAction,
} from "@/modules/competitors/actions";
import { withArticle } from "@/modules/industry/service";
import { sendMaterialAction, setMaterialRetiredAction } from "@/modules/materials/actions";
import { KIND_LABEL } from "@/modules/materials/service";
import { stageName } from "@/modules/pipeline/service";
import {
  clearDiscoveryAnswerAction,
  createObjectionAction,
  deleteObjectionAction,
  saveDiscoveryAnswerAction,
} from "@/modules/playbook/actions";
import { matchObjections } from "@/modules/playbook/service";
import type { DiscoveryItem } from "@/modules/playbook/types";
import { getBattlecardAction, getDealKitAction } from "@/modules/saleskit/actions";
import { battlecardText } from "@/modules/saleskit/service";
import type { BattlecardDeal, DealKit, KitMaterial } from "@/modules/saleskit/types";
import { sectorName } from "@/modules/sectors/service";

import { AnswerForm, BattlecardForm, GuideForm, MaterialForm, SendMaterialForm } from "./kit-forms";
import {
  Count,
  CardButton,
  KindIcon,
  KitMenu,
  KitMenuItem,
  KitMenuNote,
  KitMenuSeparator,
  KitNone,
  KitSearch,
  MoreButton,
  copyText,
  focusLater,
  useEscape,
} from "./kit-ui";
import {
  AnswerRow,
  AnswerView,
  BattlecardBody,
  BattlecardView,
  MaterialView,
  materialMeta,
  recordLine,
} from "./kit-views";

type Load = { status: "loading" } | { status: "error" } | { status: "ready"; kit: DealKit };

type Sub =
  | { k: "bc"; id: string }
  | { k: "bcEdit"; id: string }
  | { k: "bcNew" }
  | { k: "ans"; id: string }
  | { k: "ansEdit"; id: string }
  | { k: "ansNew"; text?: string }
  | { k: "guideNew" }
  | { k: "mat"; id: string }
  | { k: "matEdit"; id: string }
  | { k: "matNew" }
  | { k: "send"; id: string };

/** "A", "A and B", "A, B and C" (or "A, B or C"). */
function andList(items: readonly string[], word = "and"): string {
  if (items.length < 2) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1)}`;
}

export function DealSalesKit({ dealId }: { dealId: string }) {
  const router = useRouter();
  const w = useWord();
  const [state, setState] = useState<Load>({ status: "loading" });
  const [sub, setSub] = useState<{ view: Sub; back: string | null } | null>(null);
  const latest = useRef(0);
  const kitRef = useRef<DealKit | null>(null);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    const res = await getDealKitAction(dealId).catch(() => null);
    if (turn !== latest.current) return;
    if (res?.ok) {
      kitRef.current = res.data;
      setState({ status: "ready", kit: res.data });
    } else {
      setState((s) => {
        if (s.status !== "ready") return { status: "error" };
        notify.error("The sales kit didn't refresh. Try again in a moment.");
        return s;
      });
    }
  }, [dealId]);

  useEffect(() => {
    void load();
  }, [load]);

  const open = useCallback((view: Sub, back: string | null = null) => {
    setSub({ view, back });
  }, []);
  const back = useCallback(() => {
    setSub((s) => {
      focusLater(s?.back);
      return null;
    });
  }, []);
  useEscape(!!sub, back);

  /** After a change: fetch the kit again; `timeline` also refreshes the deal around it. */
  const changed = useCallback(
    async (timeline = false) => {
      await load();
      if (timeline) router.refresh();
    },
    [load, router],
  );

  if (state.status === "loading") return <KitSkeleton />;
  if (state.status === "error") {
    return (
      <ErrorState
        title={`We could not load the sales kit for this ${w("deal", { lower: true })}`}
        text="This is usually a dropped connection. Nothing you saved is lost."
        onRetry={() => {
          setState({ status: "loading" });
          void load();
        }}
      />
    );
  }
  const kit = state.kit;
  if (sub) {
    return (
      <SubView
        kit={kit}
        sub={sub.view}
        dealId={dealId}
        onOpen={(view) => open(view, sub.back)}
        onBack={back}
        onChanged={changed}
      />
    );
  }
  return (
    <KitMain
      kit={kit}
      dealId={dealId}
      kitRef={kitRef}
      onOpen={open}
      onChanged={changed}
    />
  );
}

function KitSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading the sales kit" className="flex flex-col gap-6">
      {[0, 1, 2].map((i) => (
        <div key={i} className="flex flex-col gap-2.5">
          <span className="bg-soft h-4 rounded-full" style={{ width: 110 + i * 30 }} />
          <div className="bg-soft flex flex-col gap-2.5 rounded-[18px] p-4">
            <span className="bg-line h-3 w-3/5 rounded-full" />
            <span className="bg-line h-3 w-11/12 rounded-full" />
            <span className="bg-line h-3 w-3/4 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  );
}

function SectionHead({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children?: React.ReactNode;
}) {
  return (
    <div className="mb-2.5 flex flex-wrap items-center gap-2">
      <h3 className="text-base font-semibold">{title}</h3>
      {count !== undefined && count > 0 && <Count n={count} />}
      <span className="flex-1" />
      {children}
    </div>
  );
}

function KitMain({
  kit,
  dealId,
  kitRef,
  onOpen,
  onChanged,
}: {
  kit: DealKit;
  dealId: string;
  kitRef: React.RefObject<DealKit | null>;
  onOpen: (view: Sub, back?: string | null) => void;
  onChanged: (timeline?: boolean) => Promise<void>;
}) {
  const w = useWord();
  const { names } = useSectors();
  const stage = stageName(useStageConfig(), kit.deal.stage);
  const sector = kit.deal.sector ? sectorName(names, kit.deal.sector) : null;
  const products = kit.deal.products.map((p) => p.name);
  return (
    <div className="flex flex-col gap-[22px]" data-sales-kit="">
      <p className="text-mute flex items-start gap-2 text-[13.5px]">
        <Filter aria-hidden className="mt-0.5 size-[15px] shrink-0" />
        <span>
          Matched to{" "}
          {[sector, andList(products)].filter(Boolean).map((part, i) => (
            <span key={i}>
              {i > 0 && ", "}
              <b className="text-ink font-semibold">{part}</b>
            </span>
          ))}
          {!sector && !products.length && `every ${w("deal", { lower: true })}`} at{" "}
          <b className="text-ink font-semibold">{stage}</b>.
        </span>
      </p>
      {kit.competitors && (
        <UpAgainst
          kit={kit}
          dealId={dealId}
          kitRef={kitRef}
          onOpen={onOpen}
          onChanged={onChanged}
        />
      )}
      <AskAt kit={kit} dealId={dealId} stage={stage} onOpen={onOpen} onChanged={onChanged} />
      <AnswersFor kit={kit} sector={sector} onOpen={onOpen} onChanged={onChanged} />
      <SendNext kit={kit} dealId={dealId} sector={sector} onOpen={onOpen} onChanged={onChanged} />
    </div>
  );
}

function UpAgainst({
  kit,
  dealId,
  kitRef,
  onOpen,
  onChanged,
}: {
  kit: DealKit;
  dealId: string;
  kitRef: React.RefObject<DealKit | null>;
  onOpen: (view: Sub, back?: string | null) => void;
  onChanged: (timeline?: boolean) => Promise<void>;
}) {
  const w = useWord();
  const [busy, start] = useTransition();
  const comps = kit.competitors!;
  const deal = w("deal", { lower: true });
  const deals = w("deal", { plural: true, lower: true });

  /** Names or removes a competitor against the latest list, so Undo works after other changes. */
  function setNamed(next: (ids: string[]) => string[], done: (ok: boolean) => void) {
    const ids = (kitRef.current?.competitors?.named ?? comps.named).map((c) => c.id);
    start(async () => {
      const res = await setDealCompetitorsAction(dealId, next(ids));
      if (!res.ok) notify.error(res.error.message);
      done(res.ok);
      await onChanged(true);
    });
  }
  const name = (id: string, label: string) =>
    setNamed(
      (ids) => (ids.includes(id) ? ids : [...ids, id]),
      (ok) => ok && notify.success(`${label} named on this ${deal}`),
    );
  const remove = (id: string, label: string) =>
    setNamed(
      (ids) => ids.filter((x) => x !== id),
      (ok) => ok && notify.undoable(`${label} removed from this ${deal}`, () => name(id, label)),
    );

  return (
    <section aria-label="Up against">
      <SectionHead title="Up against" count={comps.named.length}>
        {kit.can.editDeal && (
          <KitMenu
            trigger={
              <AppButton
                id="kit-name-competitor"
                size="sm"
                variant="ghost"
                icon={Plus}
                loading={busy}
              >
                Name a competitor
              </AppButton>
            }
          >
            {comps.options.length ? (
              comps.options.map((c) => (
                <KitMenuItem key={c.id} onSelect={() => name(c.id, c.name)}>
                  <EntityAvatar name={c.name} size={24} />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                </KitMenuItem>
              ))
            ) : (
              <KitMenuNote>
                {comps.named.length ? "Every battlecard is already here" : "No battlecards yet"}
              </KitMenuNote>
            )}
            {kit.can.editBattlecards && (
              <>
                <KitMenuSeparator />
                <KitMenuItem icon={Plus} onSelect={() => onOpen({ k: "bcNew" }, "kit-name-competitor")}>
                  New battlecard
                </KitMenuItem>
              </>
            )}
          </KitMenu>
        )}
      </SectionHead>
      {comps.named.length === 0 ? (
        <KitNone icon={Swords}>
          No competitor named yet. If the buyer mentions one, name it here to see how to win
          against them.
        </KitNone>
      ) : (
        <div className="flex flex-col gap-2">
          {comps.named.map((c) => (
            <article
              key={c.id}
              className="bg-soft flex flex-col gap-3 rounded-[18px] px-4 py-3.5 max-sm:px-3.5"
              data-kit-competitor={c.name}
            >
              <div className="flex items-center gap-3">
                <EntityAvatar name={c.name} size={40} className="bg-card" />
                <div className="min-w-0 flex-1">
                  <b className="block text-[15px] font-semibold">{c.name}</b>
                  <small className="text-mute block text-[13px]">
                    {recordLine(c.record, deals)}
                  </small>
                </div>
                <CardButton
                  id={`kit-bc-${c.id}`}
                  className="max-sm:hidden"
                  onClick={() => onOpen({ k: "bc", id: c.id }, `kit-bc-${c.id}`)}
                >
                  Full battlecard
                </CardButton>
                <KitMenu trigger={<MoreButton label={`More for ${c.name}`} />}>
                  <KitMenuItem icon={Eye} onSelect={() => onOpen({ k: "bc", id: c.id })}>
                    Full battlecard
                  </KitMenuItem>
                  <KitMenuItem
                    icon={Copy}
                    onSelect={() => copyText(battlecardText(c), "Battlecard copied")}
                  >
                    Copy as text
                  </KitMenuItem>
                  {kit.can.editDeal && (
                    <>
                      <KitMenuSeparator />
                      <KitMenuItem icon={X} onSelect={() => remove(c.id, c.name)}>
                        Remove from this {deal}
                      </KitMenuItem>
                    </>
                  )}
                </KitMenu>
              </div>
              <BattlecardBody card={c} />
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function AskAt({
  kit,
  dealId,
  stage,
  onOpen,
  onChanged,
}: {
  kit: DealKit;
  dealId: string;
  stage: string;
  onOpen: (view: Sub, back?: string | null) => void;
  onChanged: (timeline?: boolean) => Promise<void>;
}) {
  const w = useWord();
  const d = kit.discovery;
  const [editing, setEditing] = useState<{ question: string; text: string; error?: string } | null>(
    null,
  );
  const [busy, start] = useTransition();
  useEscape(!!editing, () => setEditing(null));
  const title = `Ask at ${stage}`;
  const total = d.items.length;
  const answered = d.items.filter((i) => i.answered).length;

  // the guides' questions in order, then answered questions no longer in a guide
  const groups: { key: string; label: string | null; items: DiscoveryItem[] }[] = [];
  for (const item of d.items) {
    const key = item.guideId ?? "earlier";
    let g = groups.find((x) => x.key === key);
    if (!g) {
      g = { key, label: item.guideId ? item.productName : "Asked earlier", items: [] };
      groups.push(g);
    }
    g.items.push(item);
  }

  function save(item: DiscoveryItem, text: string) {
    if (!text.trim()) {
      return setEditing({ question: item.question, text, error: "Write what they said, or press Cancel." });
    }
    start(async () => {
      const res = await saveDiscoveryAnswerAction(dealId, {
        question: item.question,
        answer: text,
        guideId: item.guideId,
      });
      if (!res.ok) {
        setEditing({ question: item.question, text, error: res.error.fields?.answer });
        return void notify.error(res.error.message);
      }
      setEditing(null);
      notify.success("Answer saved");
      await onChanged(true);
      focusLater(`kit-dq-${groups.flatMap((g) => g.items).indexOf(item)}`);
    });
  }

  function clear(item: DiscoveryItem) {
    start(async () => {
      const res = await clearDiscoveryAnswerAction(dealId, item.question);
      if (!res.ok) return void notify.error(res.error.message);
      setEditing(null);
      notify.undoable("Answer cleared", () =>
        void saveDiscoveryAnswerAction(dealId, {
          question: item.question,
          answer: item.answer,
          guideId: item.guideId,
        }).then(() => onChanged(true)),
      );
      await onChanged(true);
    });
  }

  let none: React.ReactNode = null;
  if (!total) {
    if (d.closed) {
      none = (
        <KitNone icon={ListChecks}>
          Discovery questions are asked while {withArticle(w("deal", { lower: true }))} is open.
        </KitNone>
      );
    } else if (!d.hasProducts) {
      none = (
        <KitNone icon={ListChecks}>
          Add {withArticle(w("product", { lower: true }))} to this {w("deal", { lower: true })} to see the
          questions to ask.
        </KitNone>
      );
    } else {
      none = (
        <KitNone
          icon={ListChecks}
          action={
            kit.can.editPlaybook ? (
              <CardButton
                id="kit-add-questions"
                icon={Plus}
                onClick={() => onOpen({ k: "guideNew" }, "kit-add-questions")}
              >
                Add questions
              </CardButton>
            ) : undefined
          }
        >
          No discovery questions for {andList(
            kit.deal.products.map((p) => p.name),
            "or",
          )}{" "}
          at {stage} yet.
        </KitNone>
      );
    }
  }

  let n = -1;
  return (
    <section aria-label={title}>
      <SectionHead title={title}>
        {total > 0 && (
          <span className="bg-soft rounded-full px-3 py-1 text-xs font-medium">
            {answered} of {total} answered
          </span>
        )}
      </SectionHead>
      {none ??
        groups.map((g) => (
          <div key={g.key}>
            {groups.length > 1 && (
              <span className="text-mute mt-3 mb-1.5 ml-0.5 block text-xs font-semibold first:mt-0">
                {g.label}
              </span>
            )}
            <ul className="flex flex-col gap-1.5">
              {g.items.map((item, i) => {
                n += 1;
                const ed = editing?.question === item.question ? editing : null;
                return (
                  <li
                    key={item.question}
                    className="bg-soft flex flex-wrap items-start gap-3 rounded-[14px] py-2.5 pr-2.5 pl-3"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-[11px] font-bold",
                        item.answered
                          ? "bg-ink text-shell"
                          : "bg-card text-mute shadow-[inset_0_0_0_1.5px_var(--line)]",
                      )}
                    >
                      {item.answered ? <Check className="size-3.5 stroke-[3]" /> : i + 1}
                    </span>
                    <div className="min-w-0 flex-1 pt-1 text-sm">
                      <span>{item.question}</span>
                      {item.answered && !ed && (
                        <small className="text-mute mt-0.5 block text-[13px]">
                          “{item.answer}”
                          {item.answeredBy ? ` · ${item.answeredBy}` : ""}
                        </small>
                      )}
                      {ed && (
                        <div className="mt-2 flex flex-col gap-2">
                          <label htmlFor="kit-dq-answer" className="sr-only">
                            What did they say?
                          </label>
                          <textarea
                            id="kit-dq-answer"
                            rows={2}
                            autoFocus
                            value={ed.text}
                            maxLength={2000}
                            placeholder="What did they say?"
                            onChange={(e) =>
                              setEditing({ question: item.question, text: e.target.value })
                            }
                            aria-invalid={ed.error ? true : undefined}
                            aria-describedby={ed.error ? "kit-dq-error" : undefined}
                            className={cn(
                              "bg-card focus:border-ink min-h-[70px] w-full resize-y rounded-[14px] border-[1.5px] border-transparent px-3.5 py-2.5 text-sm outline-none",
                              ed.error && "border-danger",
                            )}
                          />
                          {ed.error && (
                            <p id="kit-dq-error" className="text-danger text-xs">
                              {ed.error}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-1.5">
                            <AppButton
                              size="sm"
                              loading={busy}
                              onClick={() => save(item, ed.text)}
                            >
                              Save answer
                            </AppButton>
                            <AppButton size="sm" variant="ghost" onClick={() => setEditing(null)}>
                              Cancel
                            </AppButton>
                            {item.answered && (
                              <AppButton
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                onClick={() => clear(item)}
                              >
                                Clear answer
                              </AppButton>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                    {!ed && d.canEdit && (
                      <CardButton
                        id={`kit-dq-${n}`}
                        aria-label={`${item.answered ? "Edit the answer to" : "Answer"}: ${item.question}`}
                        onClick={() =>
                          setEditing({ question: item.question, text: item.answered ? item.answer : "" })
                        }
                      >
                        {item.answered ? "Edit" : "Answer"}
                      </CardButton>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
    </section>
  );
}

function AnswersFor({
  kit,
  sector,
  onOpen,
  onChanged,
}: {
  kit: DealKit;
  sector: string | null;
  onOpen: (view: Sub, back?: string | null) => void;
  onChanged: (timeline?: boolean) => Promise<void>;
}) {
  const w = useWord();
  const [q, setQ] = useState("");
  const [all, setAll] = useState(false);
  const fit = kit.answers;
  const searching = !!q.trim();
  const list = searching
    ? matchObjections(fit, q, {
        productCodes: kit.deal.products.map((p) => p.code),
        sector: kit.deal.sector,
      })
    : fit;
  const shown = all || searching ? list : list.slice(0, 3);
  const deal = w("deal", { lower: true });
  const products = w("product", { plural: true, lower: true });

  function remove(id: string) {
    const o = fit.find((x) => x.id === id);
    if (!o) return;
    void deleteObjectionAction(id).then(async (res) => {
      if (!res.ok) return void notify.error(res.error.message);
      notify.undoable("Answer deleted", () =>
        void createObjectionAction({
          text: o.text,
          answer: o.answer,
          productCode: o.productCode,
          sector: o.sector,
        }).then(() => onChanged()),
      );
      await onChanged();
    });
  }

  return (
    <section aria-label="Answers">
      <SectionHead title={`Answers for this ${deal}`} count={fit.length}>
        {fit.length > 1 && <span className="text-mute text-xs max-sm:hidden">Most specific first</span>}
      </SectionHead>
      {fit.length === 0 ? (
        <KitNone
          icon={BookOpen}
          action={
            kit.can.editPlaybook ? (
              <CardButton
                id="kit-add-answer"
                icon={Plus}
                onClick={() => onOpen({ k: "ansNew" }, "kit-add-answer")}
              >
                Add an answer
              </CardButton>
            ) : undefined
          }
        >
          No answers for these {products}
          {sector ? ` or ${sector}` : ""} yet.
        </KitNone>
      ) : (
        <div className="flex flex-col gap-2.5">
          <KitSearch value={q} onChange={setQ} placeholder="What did they say?" />
          {list.length === 0 ? (
            <KitNone
              icon={Search}
              action={
                kit.can.editPlaybook ? (
                  <CardButton
                    id="kit-write-answer"
                    icon={Pencil}
                    onClick={() =>
                      onOpen(
                        { k: "ansNew", text: q.trim().charAt(0).toUpperCase() + q.trim().slice(1) },
                        "kit-write-answer",
                      )
                    }
                  >
                    Write one
                  </CardButton>
                ) : undefined
              }
            >
              No answer matches “{q.trim()}”.
            </KitNone>
          ) : (
            <div className="flex flex-col gap-2">
              {shown.map((o) => (
                <AnswerRow
                  key={o.id}
                  objection={o}
                  idPrefix="kit-ans"
                  onOpen={() => onOpen({ k: "ans", id: o.id }, `kit-ans-${o.id}`)}
                  onEdit={
                    kit.can.editPlaybook
                      ? () => onOpen({ k: "ansEdit", id: o.id }, `kit-ans-${o.id}`)
                      : undefined
                  }
                  onDelete={kit.can.editPlaybook ? () => remove(o.id) : undefined}
                />
              ))}
            </div>
          )}
          {!searching && list.length > 3 && (
            <button
              type="button"
              onClick={() => setAll((v) => !v)}
              className="self-start text-[13.5px] font-semibold underline underline-offset-[3px]"
            >
              {all ? "Show fewer" : `Show all ${list.length} answers`}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

function SendNext({
  kit,
  dealId,
  sector,
  onOpen,
  onChanged,
}: {
  kit: DealKit;
  dealId: string;
  sector: string | null;
  onOpen: (view: Sub, back?: string | null) => void;
  onChanged: (timeline?: boolean) => Promise<void>;
}) {
  const w = useWord();
  const roleLabels = useVocabulary().labels.committeeRole;
  const [busy, setBusy] = useState<string | null>(null);
  const deal = w("deal", { lower: true });
  const productName = new Map(kit.deal.products.map((p) => [p.code, p.name]));

  function why(m: KitMaterial): string {
    const parts = [KIND_LABEL[m.kind]];
    if (m.fit.sector && sector) parts.push(`written for ${sector}`);
    if (m.fit.products.length) {
      parts.push(`covers ${andList(m.fit.products.map((c) => productName.get(c) ?? c))}`);
    }
    if (m.fit.roles.length) {
      parts.push(`for the ${andList(m.fit.roles.map((r) => roleLabels[r].toLowerCase()))}`);
    }
    if (m.fit.any) parts.push(`for every ${deal}`);
    return `${parts.join(", ")} · sent ${m.sentCount} ${m.sentCount === 1 ? "time" : "times"}`;
  }

  async function copyLink(m: KitMaterial) {
    setBusy(m.id);
    const res = await sendMaterialAction(m.id, dealId, { channel: "LINK" }).catch(() => null);
    setBusy(null);
    if (!res?.ok) return void notify.error(res?.error.message ?? "The link wasn't made. Try again.");
    copyText(res.data.link, `Link copied. It is logged on this ${deal}.`);
    await onChanged(true);
  }

  return (
    <section aria-label="Send next">
      <SectionHead title="Send next" count={kit.materials.length} />
      {kit.materials.length === 0 ? (
        <KitNone
          icon={FileText}
          action={
            kit.can.editMaterials ? (
              <CardButton
                id="kit-add-material"
                icon={Plus}
                onClick={() => onOpen({ k: "matNew" }, "kit-add-material")}
              >
                Add material
              </CardButton>
            ) : undefined
          }
        >
          No materials fit this {deal} yet.
        </KitNone>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {kit.materials.map((m) => (
            <li
              key={m.id}
              className="bg-soft flex items-center gap-3 rounded-[14px] py-2.5 pr-2.5 pl-3 max-sm:flex-wrap"
              data-kit-send={m.title}
            >
              <KindIcon kind={m.kind} />
              <div className="min-w-0 flex-1">
                <button
                  type="button"
                  id={`kit-mat-${m.id}`}
                  onClick={() => onOpen({ k: "mat", id: m.id }, `kit-mat-${m.id}`)}
                  className="text-left text-sm font-semibold hover:underline"
                >
                  {m.title}
                </button>
                <small className="text-mute block text-xs">{why(m)}</small>
              </div>
              <span className="flex shrink-0 gap-1.5 max-sm:w-full max-sm:justify-end">
                {kit.can.editDeal ? (
                  <>
                    <AppButton
                      size="sm"
                      variant="ghost"
                      icon={Link2}
                      loading={busy === m.id}
                      onClick={() => void copyLink(m)}
                    >
                      Copy link
                    </AppButton>
                    <CardButton
                      id={`kit-send-${m.id}`}
                      icon={Send}
                      onClick={() => onOpen({ k: "send", id: m.id }, `kit-send-${m.id}`)}
                    >
                      Send
                    </CardButton>
                  </>
                ) : (
                  <a
                    href={`/materials/${encodeURIComponent(m.id)}/file`}
                    aria-label={`Download ${m.title}`}
                    className="bg-card inline-flex h-[34px] items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold"
                  >
                    <Download aria-hidden className="size-4" />
                    Download
                  </a>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** A view or form opened from the tab, in place of it, with Back. */
function SubView({
  kit,
  sub,
  dealId,
  onOpen,
  onBack,
  onChanged,
}: {
  kit: DealKit;
  sub: Sub;
  dealId: string;
  onOpen: (view: Sub) => void;
  onBack: () => void;
  onChanged: (timeline?: boolean) => Promise<void>;
}) {
  const w = useWord();
  const fmt = useFormat();
  const stages = useStageConfig();
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [detail, setDetail] = useState<BattlecardDeal[] | null>(null);
  const deal = w("deal", { lower: true });

  useEffect(() => {
    // a form puts the cursor in its first field; a view moves focus to its title
    if (!box.current?.contains(document.activeElement)) heading.current?.focus();
  }, [sub]);

  const bcId = sub.k === "bc" ? sub.id : null;
  useEffect(() => {
    if (!bcId) return;
    let live = true;
    setDetail(null);
    void getBattlecardAction(bcId)
      .catch(() => null)
      .then((res) => live && setDetail(res?.ok ? res.data.openDeals : []));
    return () => {
      live = false;
    };
  }, [bcId]);

  const done = async (timeline = false) => {
    await onChanged(timeline);
    onBack();
  };

  const named = kit.competitors?.named ?? [];
  let title = "";
  let subtitle: string | null = null;
  let body: React.ReactNode = null;

  switch (sub.k) {
    case "bc":
    case "bcEdit": {
      const card = named.find((c) => c.id === sub.id);
      if (!card) {
        title = "This battlecard is not on this " + deal + " any more";
        break;
      }
      if (sub.k === "bc") {
        title = card.name;
        subtitle = `Battlecard · Updated ${fmt.date(card.updatedAt, { year: true })}${card.active ? "" : " · Retired"}`;
        body = (
          <BattlecardView
            card={card}
            record={card.record}
            openDeals={detail}
            canEdit={kit.can.editBattlecards}
            onEdit={() => onOpen({ k: "bcEdit", id: card.id })}
            onActive={(active) =>
              void setCompetitorActiveAction(card.id, active).then(async (res) => {
                if (!res.ok) return void notify.error(res.error.message);
                notify.undoable(
                  active ? `${card.name} restored` : `${card.name} retired`,
                  () => void setCompetitorActiveAction(card.id, !active).then(() => onChanged()),
                );
                await onChanged();
              })
            }
          />
        );
      } else {
        title = "Edit battlecard";
        subtitle = card.name;
        body = (
          <BattlecardForm
            card={card}
            onSaved={() => void done()}
            onCancel={() => onOpen({ k: "bc", id: card.id })}
          />
        );
      }
      break;
    }
    case "bcNew":
      title = "New battlecard";
      subtitle = `It is named on this ${deal} as soon as you save it.`;
      body = <BattlecardForm card={null} dealId={dealId} onSaved={() => void done(true)} onCancel={onBack} />;
      break;
    case "ans":
    case "ansEdit": {
      const o = kit.answers.find((x) => x.id === sub.id);
      if (!o) {
        title = "This answer was removed";
        break;
      }
      if (sub.k === "ans") {
        title = `“${o.text}”`;
        subtitle = `Approved answer · Updated ${fmt.date(o.updatedAt, { year: true })}`;
        body = (
          <AnswerView
            objection={o}
            canEdit={kit.can.editPlaybook}
            onEdit={() => onOpen({ k: "ansEdit", id: o.id })}
            onDelete={() =>
              void deleteObjectionAction(o.id).then(async (res) => {
                if (!res.ok) return void notify.error(res.error.message);
                notify.undoable("Answer deleted", () =>
                  void createObjectionAction({
                    text: o.text,
                    answer: o.answer,
                    productCode: o.productCode,
                    sector: o.sector,
                  }).then(() => onChanged()),
                );
                await done();
              })
            }
          />
        );
      } else {
        title = "Edit answer";
        subtitle = "Changes show to everyone straight away.";
        body = (
          <AnswerForm
            objection={o}
            products={kit.deal.products}
            onSaved={() => void done()}
            onCancel={() => onOpen({ k: "ans", id: o.id })}
          />
        );
      }
      break;
    }
    case "ansNew":
      title = "New answer";
      subtitle = "Write it once; everyone can copy it into their messages.";
      body = (
        <AnswerForm
          objection={null}
          preset={{
            text: sub.text,
            productCode: kit.deal.products[0]?.code ?? null,
            sector: kit.deal.sector,
          }}
          products={kit.deal.products}
          onSaved={() => void done()}
          onCancel={onBack}
        />
      );
      break;
    case "guideNew": {
      const first = kit.deal.products[0];
      title = "New discovery questions";
      subtitle =
        kit.deal.products.length === 1 && first
          ? `${first.name} at ${stageName(stages, kit.deal.stage)}`
          : `Pick the ${w("product", { lower: true })} they are for.`;
      body = first ? (
        <GuideForm
          guide={null}
          productCode={first.code}
          stageKey={kit.deal.stage}
          products={kit.deal.products}
          stages={[{ stage: kit.deal.stage, name: stageName(stages, kit.deal.stage) }]}
          guides={[]}
          onSaved={() => void done()}
          onCancel={onBack}
        />
      ) : null;
      break;
    }
    case "mat":
    case "matEdit":
    case "send": {
      const m = kit.materials.find((x) => x.id === sub.id);
      if (!m) {
        title = "This material is not offered here any more";
        break;
      }
      if (sub.k === "mat") {
        title = m.title;
        subtitle = `${materialMeta(m)} · Added ${fmt.date(m.createdAt, { year: true })}`;
        body = (
          <MaterialView
            material={m}
            canEdit={kit.can.editMaterials}
            onEdit={() => onOpen({ k: "matEdit", id: m.id })}
            onRetired={(retired) =>
              void setMaterialRetiredAction(m.id, retired).then(async (res) => {
                if (!res.ok) return void notify.error(res.error.message);
                notify.undoable(
                  retired ? `${m.title} retired` : `${m.title} offered again`,
                  () => void setMaterialRetiredAction(m.id, !retired).then(() => onChanged()),
                );
                await done();
              })
            }
            onSend={kit.can.editDeal ? () => onOpen({ k: "send", id: m.id }) : undefined}
          />
        );
      } else if (sub.k === "matEdit") {
        title = "Edit material";
        subtitle = "Everyone sees the new details straight away.";
        body = (
          <MaterialForm
            item={m}
            products={kit.deal.products}
            onSaved={() => void done()}
            onCancel={() => onOpen({ k: "mat", id: m.id })}
          />
        );
      } else {
        title = `Send “${m.title}”`;
        subtitle = materialMeta(m);
        body = (
          <SendMaterialForm
            material={m}
            dealId={dealId}
            contacts={kit.contacts}
            onSent={() => void done(true)}
            onCancel={onBack}
          />
        );
      }
      break;
    }
    case "matNew":
      title = "Add material";
      subtitle = "Something to send: a case study, datasheet or presentation.";
      body = (
        <MaterialForm
          item={null}
          preset={{
            sector: kit.deal.sector,
            productCodes: kit.deal.products.map((p) => p.code),
          }}
          products={kit.deal.products}
          onSaved={() => void done()}
          onCancel={onBack}
        />
      );
      break;
  }

  return (
    <div ref={box} className="flex flex-col gap-5" data-sales-kit-view={sub.k}>
      <div className="flex items-start gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to the sales kit"
          title="Back"
          className="bg-soft hover:bg-line grid size-9 shrink-0 place-items-center rounded-full transition-colors"
        >
          <ArrowLeft aria-hidden className="size-4" />
        </button>
        <div className="min-w-0 flex-1 pt-1">
          <h3 ref={heading} tabIndex={-1} className="text-lg leading-snug font-semibold outline-none">
            {title}
          </h3>
          {subtitle && <p className="text-mute text-[13px]">{subtitle}</p>}
        </div>
      </div>
      {body ?? (
        <p className="text-mute text-sm">
          Go back to see what the sales kit has for this {deal} now.
        </p>
      )}
    </div>
  );
}
