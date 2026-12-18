"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter, usePathname, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowUpDown,
  Check,
  ChevronDown,
  Copy,
  Eye,
  Filter,
  Kanban,
  Layers,
  Mail,
  Megaphone,
  MessageSquarePlus,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  type LucideIcon,
} from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DockedDrawer, useOpenParam } from "@/components/shared/docked-drawer";
import { useFormat } from "@/components/shared/organisation-locale";
import { EmptyState, ErrorState, NoResults } from "@/components/shared/page-states";
import { SectionHeader } from "@/components/shell/section-header";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  addCampaignTemplatesAction,
  addStarterTemplatesAction,
  createTemplateAction,
  decideTemplateAction,
  deleteTemplateAction,
  refreshWhatsAppStatusesAction,
  restoreTemplateAction,
  sendTestEmailAction,
  setTemplateActiveAction,
  submitWhatsAppTemplateAction,
  updateTemplateAction,
} from "@/modules/templates/actions";
import {
  CHANNEL_ORDER,
  NO_FILTER,
  blankDraft,
  copyDraft,
  draftErrors,
  draftInput,
  draftOf,
  filterTemplates,
  metaWordsChanged,
  needsWhy,
  needsYou,
  sameDraft,
  sortTemplates,
  type DraftErrors,
  type TemplateDraft,
  type TemplateFilter,
  type TemplateSort,
  type Viewer,
} from "@/modules/templates/service";
import {
  CHANNEL_LABEL,
  type LibraryTemplate,
  type PreviewPerson,
  type TemplateRow,
} from "@/modules/templates/types";
import { waProblems } from "@/modules/templates/whatsapp";

import { CampaignTemplatesDialog } from "./campaign-templates-dialog";
import { CHANNEL_HINT, CHANNEL_ICON } from "./channel-icon";
import { FieldText } from "./field-text";
import {
  MetaPill,
  ReplyRate,
  SoftPill,
  StatusControl,
  nameWithChannel,
  usedInWords,
} from "./template-bits";
import { LANGUAGE_NAME, TemplateDetail } from "./template-detail";
import { TemplateEditor } from "./template-editor";
import type { PreviewMode } from "./template-preview";
import { useTemplateWords, type TemplateWords } from "./template-words";

type Channel = TemplateRow["channel"];
type Editing = { draft: TemplateDraft; orig: TemplateDraft };

const pillClass =
  "bg-soft hover:bg-line inline-flex h-10 shrink-0 items-center gap-2 rounded-full px-3.5 text-sm font-semibold whitespace-nowrap transition-colors";
const menuClass =
  "bg-card text-ink border-line w-auto max-w-[min(340px,calc(100vw-24px))] min-w-60 rounded-3xl border p-2 shadow-[0_24px_60px_rgb(0_0_0/0.16)]";
const itemClass = "focus:bg-soft cursor-pointer gap-2.5 rounded-2xl px-3 py-2.5 text-sm";
const SORTS: readonly [TemplateSort, string, string][] = [
  ["name", "Channel and name", "Grouped by channel"],
  ["replies", "Most replies", "Best reply rate in campaigns first"],
  ["recent", "Recently changed", "Newest changes first"],
];

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Templates (Communications), option A "Tidy list": one list that fits the card at every width,
 * grouped by channel. Each row reads the message in words with its fields as chips, where it is
 * offered, its reply rate, the on/off switch and, for WhatsApp, Meta's verdict. Opening one
 * shows it filled in for a real record; Edit opens the editor with a live preview beside it.
 */
export function TemplatesView({
  templates,
  people,
  viewer,
  me,
  canSetRules,
  starterText,
  settings,
}: {
  templates: LibraryTemplate[] | "error";
  people: PreviewPerson[];
  viewer: Viewer;
  /** The signed-in person, for "Last changed by" until the page reloads. */
  me: { name: string; role: string };
  /** Admins set who approves templates (Messaging rules). */
  canSetRules: boolean;
  /** The starter set in words, for the empty state. */
  starterText: string;
  settings?: React.ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const words = useTemplateWords();
  const fmt = useFormat();
  const [openId, setOpenId] = useOpenParam();
  const [busy, start] = useTransition();

  // The server's list, with this session's changes on top until the next refresh.
  const server = templates === "error" ? null : templates;
  const [rows, setRows] = useState<LibraryTemplate[]>(server ?? []);
  const [seen, setSeen] = useState(server);
  if (server !== seen) {
    setSeen(server);
    setRows(server ?? []);
  }

  const [filter, setFilter] = useState<TemplateFilter>(NO_FILTER);
  const [sort, setSort] = useState<TemplateSort>("name");
  const [personKey, setPersonKey] = useState(people[0]?.key ?? "example");
  const [mode, setMode] = useState<PreviewMode>("filled");
  const [editing, setEditing] = useState<Editing | null>(() =>
    openId === "new" && viewer.canManage ? fresh(blankDraft("SMS")) : null,
  );
  const [errors, setErrors] = useState<DraftErrors>({});
  const [confirmDelete, setConfirmDelete] = useState<LibraryTemplate | null>(null);
  const [campaignOpen, setCampaignOpen] = useState(false);
  const [adding, startAdding] = useTransition();
  const searchRef = useRef<HTMLInputElement>(null);

  const allPeople = people.length
    ? people
    : [
        {
          key: "example",
          kind: "example" as const,
          name: "Chipo Banda",
          company: null,
          stageKey: null,
          phone: null,
          email: null,
          values: { contactFirstName: "Chipo", senderName: me.name },
        },
      ];
  const current = editing ? null : (rows.find((t) => t.id === openId) ?? null);
  const savedForEdit = editing?.draft.id
    ? (rows.find((t) => t.id === editing.draft.id) ?? null)
    : null;

  const visibleBase = useMemo(
    () => filterTemplates(rows, filter, words.labels, viewer, true),
    [rows, filter, words.labels, viewer],
  );
  const list = useMemo(
    () => sortTemplates(filterTemplates(rows, filter, words.labels, viewer), sort),
    [rows, filter, words.labels, viewer, sort],
  );
  const needs = rows.filter((t) => needsYou(t, viewer));

  // ---------- changes ----------

  const patchRow = (row: TemplateRow, extra: Partial<LibraryTemplate> = {}) =>
    setRows((all) =>
      all.map((t) =>
        t.id === row.id ? { ...t, ...row, stats: t.stats, changedBy: me.name, ...extra } : t,
      ),
    );

  function toggle(t: LibraryTemplate, next = !t.active) {
    setRows((all) => all.map((x): LibraryTemplate => (x.id === t.id ? { ...x, active: next } : x)));
    start(async () => {
      const res = await setTemplateActiveAction(t.id, next);
      if (!res.ok) {
        setRows((all) =>
          all.map((x): LibraryTemplate => (x.id === t.id ? { ...x, active: t.active } : x)),
        );
        notify.error(res.error.message);
        return;
      }
      patchRow(res.data);
      notify.success(
        next
          ? `${nameWithChannel(t)} is on. Reps can use it again`
          : `${nameWithChannel(t)} is off. Reps no longer see it`,
        { action: { label: "Undo", onClick: () => toggle({ ...t, active: next }, !next) } },
      );
      router.refresh();
    });
  }

  function remove(t: LibraryTemplate) {
    setConfirmDelete(null);
    start(async () => {
      const res = await deleteTemplateAction(t.id);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      setRows((all) => all.filter((x) => x.id !== t.id));
      if (openId === t.id) setOpenId(null);
      notify.success(`${nameWithChannel(t)} deleted`, {
        action: { label: "Undo", onClick: () => restore(t) },
      });
      router.refresh();
    });
  }

  function restore(t: LibraryTemplate) {
    start(async () => {
      const res = await restoreTemplateAction(t.id);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      setRows((all) => [
        ...all.filter((x) => x.id !== t.id),
        { ...t, ...res.data, stats: t.stats },
      ]);
      notify.success(`${nameWithChannel(t)} is back`);
      router.refresh();
    });
  }

  function askDelete(t: LibraryTemplate) {
    if (t.used.length) setConfirmDelete(t);
    else remove(t);
  }

  function decide(t: LibraryTemplate, approve: boolean) {
    start(async () => {
      const res = await decideTemplateAction(t.id, approve);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      setRows((all) =>
        all.map((x): LibraryTemplate =>
          x.id === t.id
            ? { ...x, approval: approve ? "APPROVED" : "REJECTED", changedBy: me.name }
            : x,
        ),
      );
      notify.success(
        approve
          ? `${nameWithChannel(t)} approved. Reps can use it now`
          : `${nameWithChannel(t)} sent back${t.writer ? ` to ${t.writer.name}` : ""}`,
      );
      router.refresh();
    });
  }

  function toMeta(t: LibraryTemplate) {
    const problems = waProblems(t);
    if (problems.length) {
      openEdit(t);
      notify.info(
        `Fix ${problems.length === 1 ? "1 thing" : `${problems.length} things`} Meta would refuse first`,
      );
      return;
    }
    start(async () => {
      const res = await submitWhatsAppTemplateAction(t.id);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      const sent = res.data.status === "PENDING";
      setRows((all) =>
        all.map((x): LibraryTemplate =>
          x.id === t.id
            ? {
                ...x,
                waStatus: sent ? "PENDING" : "NOT_SUBMITTED",
                waReason: sent ? null : res.data.message,
                waSubmittedAt: sent ? new Date().toISOString() : x.waSubmittedAt,
              }
            : x,
        ),
      );
      if (sent) notify.success(`${nameWithChannel(t)} sent to Meta. Its answer shows here`);
      else notify.error(res.data.message);
      router.refresh();
    });
  }

  function testEmail(t: LibraryTemplate) {
    start(async () => {
      const res = await sendTestEmailAction(t.id);
      if (res.ok) notify.success(`Test sent to ${res.data.to}`);
      else notify.error(res.error.message);
    });
  }

  function openInMessages(t: LibraryTemplate) {
    notify.info(`New message is open. Pick who it goes to, then pick ${t.name} from the templates`);
    router.push("/messages?compose=1");
  }

  // ---------- the editor ----------

  function openNew(draft?: TemplateDraft) {
    const d = draft ?? blankDraft(filter.channel === "ALL" ? "SMS" : filter.channel);
    setErrors({});
    setEditing(fresh(d));
    setOpenId("new");
  }

  function openEdit(t: LibraryTemplate) {
    setErrors({});
    setEditing(fresh(draftOf(t)));
    if (openId !== t.id) setOpenId(t.id);
  }

  function duplicate(t: LibraryTemplate) {
    const taken = rows.filter((x) => x.channel === t.channel).map((x) => x.name);
    openNew(copyDraft(t, taken));
    notify.info(`A copy of ${nameWithChannel(t)} is open. Rename it, then add it`);
  }

  function closeEditor() {
    if (!editing) return;
    const kept = editing;
    const changed = !sameDraft(kept.draft, kept.orig);
    setEditing(null);
    setErrors({});
    if (!kept.draft.id) setOpenId(null);
    if (changed) {
      notify.info("Changes not saved", {
        action: {
          label: "Undo",
          onClick: () => {
            setEditing(kept);
            setOpenId(kept.draft.id ?? "new");
          },
        },
      });
    }
  }

  function focusError(e: DraftErrors, d: TemplateDraft) {
    const first = (["name", "subject", "body", "buttons"] as const).find((k) => e[k]);
    const selector =
      first === "name"
        ? "#tpl-name"
        : first === "subject"
          ? "[aria-labelledby='tpl-subject']"
          : first === "body"
            ? "[aria-labelledby='tpl-message'], [aria-label='Blocks of the email'] [role='textbox']"
            : first === "buttons"
              ? `#tpl-button-${Math.max(
                  0,
                  d.waButtons.findIndex((b) => !b.text.trim()),
                )}`
              : null;
    if (!selector) return;
    requestAnimationFrame(() => document.querySelector<HTMLElement>(selector)?.focus());
  }

  function save() {
    if (!editing) return;
    const d = editing.draft;
    const local = draftErrors(d, rows, CHANNEL_LABEL[d.channel]);
    if (Object.keys(local).length) {
      setErrors(local);
      focusError(local, d);
      return;
    }
    const saved = savedForEdit;
    const back = saved !== null && metaWordsChanged(d, saved);
    start(async () => {
      const res = d.id
        ? await updateTemplateAction(d.id, draftInput(d))
        : await createTemplateAction(draftInput(d));
      if (!res.ok) {
        const fields = res.error.fields ?? {};
        const mapped: DraftErrors = {};
        for (const [k, v] of Object.entries(fields)) {
          if (k === "name" || k === "subject" || k === "body") mapped[k] = v;
          else if (k === "design") mapped.body = v;
          else if (k.startsWith("waButtons")) mapped.buttons = v;
        }
        if (Object.keys(mapped).length) {
          setErrors(mapped);
          focusError(mapped, d);
        } else {
          notify.error(res.error.message);
        }
        return;
      }
      const row = res.data;
      const waiting = row.approval === "PENDING" ? ". It waits for a manager's approval" : "";
      if (d.id) {
        patchRow(row);
        notify.success(
          back
            ? `${nameWithChannel(row)} saved. The words changed, so send it to Meta again`
            : `${nameWithChannel(row)} saved${waiting}`,
        );
      } else {
        setRows((all) => [
          ...all,
          {
            ...row,
            stats: { sent: 0, replied: 0 },
            used: [],
            writer: { name: me.name, role: me.role },
            changedBy: me.name,
          },
        ]);
        notify.success(
          `${nameWithChannel(row)} added${
            waiting || (row.channel === "WHATSAPP" ? ". Send it to Meta when it is ready" : "")
          }`,
          { action: { label: "Undo", onClick: () => undoAdd(row) } },
        );
      }
      setEditing(null);
      setErrors({});
      setOpenId(row.id);
      router.refresh();
    });
  }

  function undoAdd(row: TemplateRow) {
    start(async () => {
      const res = await deleteTemplateAction(row.id);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      setRows((all) => all.filter((x) => x.id !== row.id));
      setOpenId(null);
      notify.success(`${nameWithChannel(row)} removed`);
      router.refresh();
    });
  }

  // ---------- adding sets ----------

  function addStarters() {
    startAdding(async () => {
      const res = await addStarterTemplatesAction();
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(
        res.data === 0
          ? "The starter templates are already here"
          : `${count(res.data, "starter template", "starter templates")} added`,
      );
      router.refresh();
    });
  }

  function addCampaign(keys: string[], channels: Channel[]) {
    startAdding(async () => {
      const res = await addCampaignTemplatesAction({ keys, channels });
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      setCampaignOpen(false);
      notify.success(
        res.data === 0
          ? "You already have templates for these campaigns"
          : `${count(res.data, "campaign template", "campaign templates")} added`,
      );
      router.refresh();
    });
  }

  function checkMeta() {
    startAdding(async () => {
      const res = await refreshWhatsAppStatusesAction();
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(res.data.message);
      router.refresh();
    });
  }

  function openRules() {
    const next = new URLSearchParams(params);
    next.set("settings", "comms");
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  }

  // The modal's close is stable (it watches it to restore focus); it does what fits the moment.
  const closeLatest = useRef<() => void>(() => {});
  useEffect(() => {
    closeLatest.current = editing ? closeEditor : () => setOpenId(null);
  });
  const closeModal = useCallback(() => closeLatest.current(), []);

  // ---------- the page ----------

  const pendingMeta = rows.some((t) => t.channel === "WHATSAPP" && t.waStatus === "PENDING");
  const header = (
    <SectionHeader
      actions={
        <div className="flex items-center gap-2">
          {(viewer.canManage || canSetRules) && (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="More template tools"
                title="More"
                className="bg-card hover:bg-line grid size-11 place-items-center rounded-full transition-colors"
              >
                <MoreHorizontal aria-hidden className="size-5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" sideOffset={8} className={cn(menuClass, "min-w-72")}>
                {viewer.canManage && (
                  <>
                    <DropdownMenuItem className={itemClass} onSelect={() => setCampaignOpen(true)}>
                      <Megaphone aria-hidden className="size-4" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">Add campaign templates</span>
                        <span className="text-mute block text-xs">
                          Pick the campaigns you want messages for
                        </span>
                      </span>
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      className={itemClass}
                      onSelect={addStarters}
                      disabled={adding}
                    >
                      <Layers aria-hidden className="size-4" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold">Add starter templates</span>
                        <span className="text-mute block text-xs">{capitalise(starterText)}</span>
                      </span>
                    </DropdownMenuItem>
                    {pendingMeta && (
                      <DropdownMenuItem
                        className={itemClass}
                        onSelect={checkMeta}
                        disabled={adding}
                      >
                        <RefreshCw aria-hidden className="size-4" />
                        <span className="font-semibold">Check Meta reviews now</span>
                      </DropdownMenuItem>
                    )}
                  </>
                )}
                {canSetRules && (
                  <>
                    {viewer.canManage && <DropdownMenuSeparator className="bg-line mx-2" />}
                    <DropdownMenuItem className={itemClass} onSelect={openRules}>
                      <ShieldCheck aria-hidden className="size-4" />
                      <span className="font-semibold">Who approves templates</span>
                    </DropdownMenuItem>
                  </>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {viewer.canManage && (
            <AppButton
              variant="hero"
              icon={Plus}
              aria-label="New template"
              onClick={() => openNew()}
              className="max-sm:size-11 max-sm:p-0"
            >
              <span className="max-sm:sr-only">New template</span>
            </AppButton>
          )}
          {settings}
        </div>
      }
    />
  );

  if (templates === "error") {
    return (
      <>
        {header}
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <ErrorState
            title="We could not load the templates"
            text="This is usually a dropped connection. Nothing you saved is lost."
            onRetry={() => router.refresh()}
          />
        </section>
      </>
    );
  }

  const channelFor = (t: LibraryTemplate) => CHANNEL_LABEL[t.channel];
  const filtered =
    filter.q.trim() !== "" ||
    filter.stage !== "ALL" ||
    filter.purpose !== "ALL" ||
    filter.status !== "ALL" ||
    filter.channel !== "ALL";

  return (
    <>
      {header}
      {rows.length === 0 ? (
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <EmptyState
            title="No templates yet"
            text={`Write a message once and your team reuses it, with each person's details filled in. Start with the starter set (${starterText}), or write your own.`}
            actions={
              viewer.canManage ? (
                <>
                  <AppButton icon={Layers} loading={adding} onClick={addStarters}>
                    Add starter templates
                  </AppButton>
                  <AppButton variant="tertiary" icon={Pencil} onClick={() => openNew()}>
                    Write my own
                  </AppButton>
                </>
              ) : (
                <p className="text-mute text-sm">
                  A manager adds them; they show here for you to use.
                </p>
              )
            }
          />
        </section>
      ) : (
        <section aria-label="Templates" className="bg-card rounded-card p-4 md:p-[26px]">
          {needs.length > 0 && (
            <div
              role="status"
              className="bg-soft mb-4 flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-[20px] py-2.5 pr-2.5 pl-3"
            >
              <span className="bg-card grid size-9 shrink-0 place-items-center rounded-full">
                <AlertTriangle aria-hidden className="size-4" />
              </span>
              <div className="text-mute min-w-0 flex-[1_1_calc(100%-48px)] text-xs leading-snug sm:flex-1">
                <b className="text-ink block text-sm font-semibold">
                  {needs.length === 1
                    ? "1 template needs you"
                    : `${needs.length} templates need you`}
                </b>
                {needs.map((t) => `${nameWithChannel(t)}: ${needsWhy(t)}`).join(" · ")}
              </div>
              <AppButton
                size="sm"
                variant="tertiary"
                aria-pressed={filter.status === "NEEDS"}
                className="bg-card hover:bg-line max-sm:ml-12"
                onClick={() =>
                  setFilter(
                    filter.status === "NEEDS" ? NO_FILTER : { ...NO_FILTER, status: "NEEDS" },
                  )
                }
              >
                {filter.status === "NEEDS" ? "Show all" : "Show them"}
              </AppButton>
            </div>
          )}

          <div
            role="group"
            aria-label="Channel"
            className="-mx-1 mb-3.5 flex shrink-0 gap-1.5 overflow-x-auto px-1 pb-1"
          >
            {(["ALL", ...CHANNEL_ORDER] as const).map((c) => {
              const on = filter.channel === c;
              const n =
                c === "ALL"
                  ? visibleBase.length
                  : visibleBase.filter((t) => t.channel === c).length;
              const Icon = c === "ALL" ? null : CHANNEL_ICON[c];
              return (
                <button
                  key={c}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setFilter({ ...filter, channel: c })}
                  className={cn(
                    "inline-flex h-9 shrink-0 items-center gap-2 rounded-full px-3.5 text-sm font-semibold transition-colors",
                    on ? "bg-ink text-shell" : "bg-soft hover:bg-line",
                  )}
                >
                  {Icon && <Icon aria-hidden className="size-4" />}
                  {c === "ALL" ? "All" : CHANNEL_LABEL[c]}
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-xs font-bold tabular-nums",
                      on ? "bg-shell/20" : "bg-card",
                    )}
                  >
                    {n}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="mb-3.5 flex flex-wrap items-center gap-2">
            <label className="bg-soft focus-within:ring-ink relative flex h-10 min-w-0 flex-[1_1_100%] items-center rounded-full focus-within:ring-2 sm:max-w-[300px] sm:flex-[0_1_300px]">
              <Search
                aria-hidden
                className="text-mute pointer-events-none absolute left-3.5 size-4"
              />
              <input
                ref={searchRef}
                type="search"
                value={filter.q}
                onChange={(e) => setFilter({ ...filter, q: e.target.value })}
                placeholder="Search names and words"
                aria-label="Search templates"
                autoComplete="off"
                className="h-full w-full min-w-0 rounded-full bg-transparent pr-4 pl-10 text-sm outline-none"
              />
            </label>
            <div className="-mx-4 flex min-w-0 flex-[1_1_100%] gap-2 overflow-x-auto px-4 pb-0.5 sm:mx-0 sm:flex-1 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0">
              <PillMenu
                icon={Kanban}
                label={
                  filter.stage === "ALL"
                    ? "Stage"
                    : filter.stage === "ANY"
                      ? "Any stage"
                      : (words.stageName(filter.stage) ?? "Stage")
                }
                active={filter.stage !== "ALL"}
                aria={`Stage: ${filter.stage === "ALL" ? "every stage" : (words.stageName(filter.stage) ?? "any stage")}`}
                value={filter.stage}
                onPick={(stage) => setFilter({ ...filter, stage })}
                options={[
                  { value: "ALL", text: "Every stage" },
                  { value: "ANY", text: "Any stage", hint: "Offered at every stage" },
                  ...words.stages.map((s) => ({ value: s.key, text: s.name })),
                ]}
              />
              <PillMenu
                icon={Megaphone}
                label={
                  filter.purpose === "ALL"
                    ? "Campaign"
                    : filter.purpose === "NONE"
                      ? "No campaign"
                      : (words.playName(filter.purpose) ?? "Campaign")
                }
                active={filter.purpose !== "ALL"}
                aria={`Campaign: ${filter.purpose === "ALL" ? "every campaign" : (words.playName(filter.purpose) ?? "no campaign")}`}
                value={filter.purpose}
                onPick={(purpose) => setFilter({ ...filter, purpose })}
                options={[
                  { value: "ALL", text: "Every campaign" },
                  { value: "NONE", text: "No campaign", hint: "Written for everyday use" },
                  ...words.plays.map((p) => ({ value: p.key, text: p.title })),
                ]}
              />
              <PillMenu
                icon={Filter}
                label={{ ALL: "Status", ON: "On", OFF: "Off", NEEDS: "Needs you" }[filter.status]}
                active={filter.status !== "ALL"}
                aria={`Status: ${{ ALL: "every status", ON: "on", OFF: "off", NEEDS: "needs you" }[filter.status]}`}
                value={filter.status}
                onPick={(status) =>
                  setFilter({ ...filter, status: status as TemplateFilter["status"] })
                }
                options={[
                  { value: "ALL", text: "Every status" },
                  { value: "ON", text: "On", hint: "Reps can use them" },
                  { value: "OFF", text: "Off", hint: "Switched off, kept for later" },
                  {
                    value: "NEEDS",
                    text: `Needs you (${needs.length})`,
                    hint: "Waiting on Meta or on your approval",
                  },
                ]}
              />
              <span className="hidden flex-1 sm:block" />
              <PillMenu
                icon={ArrowUpDown}
                label={SORTS.find(([k]) => k === sort)![1]}
                active={false}
                chevron={false}
                aria={`Sort: ${SORTS.find(([k]) => k === sort)![1]}`}
                value={sort}
                align="end"
                onPick={(v) => setSort(v as TemplateSort)}
                options={SORTS.map(([value, text, hint]) => ({ value, text, hint }))}
              />
            </div>
            <span className="text-mute hidden shrink-0 text-xs md:inline" aria-live="polite">
              {count(list.length, "template", "templates")}
            </span>
          </div>

          {list.length === 0 ? (
            filter.q.trim() ? (
              <NoResults
                title={`No templates match "${filter.q.trim()}"`}
                text="Search looks at names, subjects and the words in each message."
                onClear={() => {
                  setFilter({ ...filter, q: "" });
                  searchRef.current?.focus();
                }}
              />
            ) : (
              <div className="flex flex-col items-center px-4 py-[30px] text-center">
                <h2 className="mb-1.5 text-lg font-semibold">No templates match these filters</h2>
                <p className="text-mute mb-4 max-w-[360px] text-sm">
                  Try another channel, stage or status.
                </p>
                <AppButton variant="secondary" onClick={() => setFilter(NO_FILTER)}>
                  Show all templates
                </AppButton>
              </div>
            )
          ) : (
            <div className="@container">
              <div
                aria-hidden
                className="text-mute hidden grid-cols-[minmax(0,1fr)_124px_104px_140px_34px] gap-x-3.5 px-4 pb-1 text-xs @min-[760px]:grid"
              >
                <span>Template</span>
                <span>Offered at</span>
                <span title="Replies to campaign sends">Replies</span>
                <span>Status</span>
                <span />
              </div>
              {filter.channel === "ALL" && sort === "name" ? (
                CHANNEL_ORDER.map((c) => {
                  const group = list.filter((t) => t.channel === c);
                  if (!group.length) return null;
                  const Icon = CHANNEL_ICON[c];
                  return (
                    <section key={c} aria-label={`${CHANNEL_LABEL[c]} templates`}>
                      <div className="mx-1 mt-5 mb-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 first:mt-1.5">
                        <span className="bg-soft grid size-7 place-items-center rounded-full">
                          <Icon aria-hidden className="size-3.5" />
                        </span>
                        <h2 className="text-[15px] font-semibold">{CHANNEL_LABEL[c]}</h2>
                        <span className="bg-soft rounded-full px-1.5 text-xs font-bold tabular-nums">
                          {group.length}
                        </span>
                        <span className="text-mute text-xs">{CHANNEL_HINT[c]}</span>
                      </div>
                      <Rows
                        list={group}
                        words={words}
                        viewer={viewer}
                        openId={openId}
                        onOpen={(t) => setOpenId(t.id)}
                        actions={{
                          toggle,
                          askDelete,
                          decide,
                          toMeta,
                          testEmail,
                          openInMessages,
                          openEdit,
                          duplicate,
                        }}
                      />
                    </section>
                  );
                })
              ) : (
                <Rows
                  list={list}
                  words={words}
                  viewer={viewer}
                  openId={openId}
                  onOpen={(t) => setOpenId(t.id)}
                  actions={{
                    toggle,
                    askDelete,
                    decide,
                    toMeta,
                    testEmail,
                    openInMessages,
                    openEdit,
                    duplicate,
                  }}
                />
              )}
              <p className="text-mute mt-3 text-xs md:hidden">
                {count(list.length, "template", "templates")}
                {filtered ? " match" : ""}
              </p>
            </div>
          )}
        </section>
      )}

      <DockedDrawer
        open={editing !== null || current !== null}
        onClose={closeModal}
        record={false}
        size={editing ? "xl" : "lg"}
        title={
          editing
            ? editing.orig.id
              ? "Edit template"
              : "New template"
            : (current?.name ?? "Template")
        }
        subtitle={
          editing
            ? editing.orig.id
              ? `${editing.orig.name} (${CHANNEL_LABEL[editing.orig.channel]})`
              : "Write it once. Reps reuse it with each person's details filled in."
            : current
              ? [
                  channelFor(current),
                  current.stageKey
                    ? `Offered at ${words.stageName(current.stageKey)}`
                    : "Any stage",
                  words.playName(current.purpose),
                ]
                  .filter(Boolean)
                  .join(" · ")
              : undefined
        }
        avatar={
          !editing && current ? (
            <span className="bg-soft grid size-11 shrink-0 place-items-center rounded-full">
              {(() => {
                const Icon = CHANNEL_ICON[current.channel];
                return <Icon aria-hidden className="size-[18px]" />;
              })()}
            </span>
          ) : undefined
        }
        footer={
          editing ? (
            <>
              <AppButton variant="secondary" onClick={closeEditor} disabled={busy}>
                Cancel
              </AppButton>
              <AppButton icon={Check} loading={busy} onClick={save}>
                {editing.orig.id ? "Save template" : "Add template"}
              </AppButton>
            </>
          ) : current ? (
            <DetailFooter
              t={current}
              viewer={viewer}
              busy={busy}
              onDelete={() => askDelete(current)}
              onDuplicate={() => duplicate(current)}
              onTest={() => testEmail(current)}
              onUse={() => openInMessages(current)}
              onEdit={() => openEdit(current)}
            />
          ) : undefined
        }
      >
        {editing ? (
          <TemplateEditor
            draft={editing.draft}
            onChange={(draft) => setEditing((e) => (e ? { ...e, draft } : e))}
            errors={errors}
            onClearError={(k) =>
              setErrors((e) => {
                if (!e[k]) return e;
                const next = { ...e };
                delete next[k];
                return next;
              })
            }
            saved={savedForEdit}
            people={allPeople}
            personKey={personKey}
            onPerson={setPersonKey}
            mode={mode}
            onMode={setMode}
            words={words}
          />
        ) : current ? (
          <TemplateDetail
            t={current}
            words={words}
            viewer={viewer}
            people={allPeople}
            personKey={personKey}
            onPerson={setPersonKey}
            mode={mode}
            onMode={setMode}
            busy={busy}
            onToggle={() => toggle(current)}
            onDecide={(approve) => decide(current, approve)}
            onToMeta={() => toMeta(current)}
            onEdit={() => openEdit(current)}
          />
        ) : null}
      </DockedDrawer>

      <ConfirmDialog
        open={confirmDelete !== null}
        onOpenChange={(open) => !open && setConfirmDelete(null)}
        title={confirmDelete ? `Delete ${nameWithChannel(confirmDelete)}?` : "Delete template?"}
        description={
          confirmDelete
            ? `It is used in ${usedInWords(confirmDelete, fmt.timeZone)}. ${
                confirmDelete.used.some((u) => u.kind === "SEQUENCE")
                  ? "The sequence step will have no message until you pick another template. "
                  : ""
              }Messages already sent stay as they are.`
            : ""
        }
        actionLabel="Delete"
        destructive
        busy={busy}
        onConfirm={() => confirmDelete && remove(confirmDelete)}
      />

      <CampaignTemplatesDialog
        open={campaignOpen}
        onOpenChange={setCampaignOpen}
        words={words}
        busy={adding}
        onAdd={addCampaign}
      />
    </>
  );
}

function fresh(d: TemplateDraft): Editing {
  return { draft: d, orig: structuredClone(d) };
}

function capitalise(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

type RowActions = {
  toggle: (t: LibraryTemplate) => void;
  askDelete: (t: LibraryTemplate) => void;
  decide: (t: LibraryTemplate, approve: boolean) => void;
  toMeta: (t: LibraryTemplate) => void;
  testEmail: (t: LibraryTemplate) => void;
  openInMessages: (t: LibraryTemplate) => void;
  openEdit: (t: LibraryTemplate) => void;
  duplicate: (t: LibraryTemplate) => void;
};

function Rows({
  list,
  words,
  viewer,
  openId,
  onOpen,
  actions,
}: {
  list: LibraryTemplate[];
  words: TemplateWords;
  viewer: Viewer;
  openId: string | null;
  onOpen: (t: LibraryTemplate) => void;
  actions: RowActions;
}) {
  return (
    <ul className="flex flex-col gap-1.5">
      {list.map((t) => (
        <TemplateRowItem
          key={t.id}
          t={t}
          words={words}
          viewer={viewer}
          selected={openId === t.id}
          onOpen={() => onOpen(t)}
          actions={actions}
        />
      ))}
    </ul>
  );
}

/** One template: the name and its words on the left, then stage, replies, status and more. */
function TemplateRowItem({
  t,
  words,
  viewer,
  selected,
  onOpen,
  actions,
}: {
  t: LibraryTemplate;
  words: TemplateWords;
  viewer: Viewer;
  selected: boolean;
  onOpen: () => void;
  actions: RowActions;
}) {
  const Icon = CHANNEL_ICON[t.channel];
  const off = !t.active;
  const body = t.body.replace(/\s*\n+\s*/g, " ");
  return (
    <li
      onClick={onOpen}
      className={cn(
        "bg-soft hover:bg-line grid min-h-[66px] cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-2xl px-3.5 py-3 transition-colors",
        "@min-[760px]:grid-cols-[minmax(0,1fr)_124px_104px_140px_34px] @min-[760px]:gap-x-3.5 @min-[760px]:px-4 @min-[760px]:py-2.5",
        selected && "shadow-[inset_0_0_0_2px_var(--ink)]",
      )}
    >
      <div className="col-start-1 row-start-1 flex min-w-0 items-center gap-3">
        <span className="bg-card grid size-[34px] shrink-0 place-items-center rounded-full">
          <Icon aria-hidden className="size-[15px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpen();
              }}
              aria-label={nameWithChannel(t)}
              className={cn(
                "min-w-0 truncate rounded-md text-left text-sm font-semibold",
                off && "text-mute",
              )}
            >
              {t.name}
            </button>
            {t.channel === "WHATSAPP" && <MetaPill status={t.waStatus} className="max-sm:hidden" />}
            {t.language !== "en" && <SoftPill>{LANGUAGE_NAME[t.language] ?? t.language}</SoftPill>}
          </span>
          <span
            className={cn(
              "text-mute mt-0.5 line-clamp-2 text-xs leading-normal @min-[760px]:line-clamp-1",
              off && "opacity-80",
            )}
          >
            {t.channel === "EMAIL" && t.subject && (
              <>
                <span className={cn("font-medium", off ? "text-mute" : "text-ink")}>
                  <FieldText
                    text={t.subject}
                    labels={words.labels}
                    chipClassName="text-[11.5px] leading-[18px]"
                  />
                </span>
                {" · "}
              </>
            )}
            <FieldText
              text={body}
              labels={words.labels}
              chipClassName="text-[11.5px] leading-[18px]"
            />
          </span>
        </span>
      </div>

      <div className="col-span-2 row-start-2 flex flex-wrap items-center gap-2.5 pl-[46px] max-sm:pl-0 @min-[760px]:contents">
        {t.channel === "WHATSAPP" && <MetaPill status={t.waStatus} className="sm:hidden" />}
        <span className="@min-[760px]:col-start-2 @min-[760px]:row-start-1">
          {t.stageKey ? (
            <SoftPill className="max-w-[124px] truncate">{words.stageName(t.stageKey)}</SoftPill>
          ) : (
            <span className="text-mute text-xs">Any stage</span>
          )}
        </span>
        <span className="@min-[760px]:col-start-3 @min-[760px]:row-start-1">
          <span className="@min-[760px]:hidden">
            <ReplyRate t={t} inline />
          </span>
          <span className="hidden @min-[760px]:block">
            <ReplyRate t={t} />
          </span>
        </span>
        <span className="ml-auto @min-[760px]:col-start-4 @min-[760px]:row-start-1 @min-[760px]:ml-0">
          <StatusControl t={t} canManage={viewer.canManage} onToggle={() => actions.toggle(t)} />
        </span>
      </div>

      <div
        className="col-start-2 row-start-1 self-start @min-[760px]:col-start-5 @min-[760px]:self-center"
        onClick={(e) => e.stopPropagation()}
      >
        <RowMenu t={t} viewer={viewer} onOpen={onOpen} actions={actions} />
      </div>
    </li>
  );
}

function RowMenu({
  t,
  viewer,
  onOpen,
  actions,
}: {
  t: LibraryTemplate;
  viewer: Viewer;
  onOpen: () => void;
  actions: RowActions;
}) {
  const wa = t.channel === "WHATSAPP";
  const canMeta =
    viewer.canManage && wa && (t.waStatus === "NOT_SUBMITTED" || t.waStatus === "REJECTED");
  const item = (icon: LucideIcon, text: string, onSelect: () => void) => {
    const Icon = icon;
    return (
      <DropdownMenuItem className={itemClass} onSelect={onSelect}>
        <Icon aria-hidden className="size-4" />
        <span className="font-semibold">{text}</span>
      </DropdownMenuItem>
    );
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`More for ${nameWithChannel(t)}`}
        className="bg-card hover:bg-shell grid size-[34px] place-items-center rounded-full transition-colors"
      >
        <MoreHorizontal aria-hidden className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className={menuClass}>
        <DropdownMenuLabel className="text-mute truncate px-3 pt-2 pb-1 text-xs font-semibold">
          {nameWithChannel(t)}
        </DropdownMenuLabel>
        {item(Eye, "Preview", onOpen)}
        {viewer.canManage && item(Pencil, "Edit", () => actions.openEdit(t))}
        {item(MessageSquarePlus, "Use in a message", () => actions.openInMessages(t))}
        {viewer.canManage && item(Copy, "Duplicate", () => actions.duplicate(t))}
        {canMeta &&
          item(Send, t.waStatus === "REJECTED" ? "Send to Meta again" : "Send to Meta", () =>
            actions.toMeta(t),
          )}
        {viewer.canManage &&
          t.channel === "EMAIL" &&
          item(Mail, "Send me a test", () => actions.testEmail(t))}
        {viewer.canApprove &&
          t.approval === "PENDING" &&
          item(Check, "Approve", () => actions.decide(t, true))}
        {viewer.canManage && (
          <>
            <DropdownMenuSeparator className="bg-line mx-2" />
            {t.approval === "APPROVED" &&
              item(t.active ? Pause : Play, t.active ? "Switch off" : "Switch on", () =>
                actions.toggle(t),
              )}
            {item(Trash2, "Delete", () => actions.askDelete(t))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function DetailFooter({
  t,
  viewer,
  busy,
  onDelete,
  onDuplicate,
  onTest,
  onUse,
  onEdit,
}: {
  t: LibraryTemplate;
  viewer: Viewer;
  busy: boolean;
  onDelete: () => void;
  onDuplicate: () => void;
  onTest: () => void;
  onUse: () => void;
  onEdit: () => void;
}) {
  return (
    <div className="flex w-full flex-wrap items-center gap-2">
      {viewer.canManage && (
        <>
          <AppButton size="sm" variant="ghost" icon={Trash2} disabled={busy} onClick={onDelete}>
            Delete
          </AppButton>
          <AppButton size="sm" variant="ghost" icon={Copy} disabled={busy} onClick={onDuplicate}>
            Duplicate
          </AppButton>
          {t.channel === "EMAIL" && (
            <AppButton size="sm" variant="ghost" icon={Mail} disabled={busy} onClick={onTest}>
              Send me a test
            </AppButton>
          )}
        </>
      )}
      <span className="hidden flex-1 sm:block" />
      <AppButton
        variant="tertiary"
        icon={MessageSquarePlus}
        onClick={onUse}
        className="max-sm:flex-1"
      >
        Use in a message
      </AppButton>
      {viewer.canManage && (
        <AppButton icon={Pencil} onClick={onEdit} className="max-sm:flex-[1_1_100%]">
          Edit
        </AppButton>
      )}
    </div>
  );
}

function PillMenu({
  icon: Icon,
  label,
  active,
  aria,
  value,
  options,
  onPick,
  chevron = true,
  align = "start",
}: {
  icon: LucideIcon;
  label: string;
  active: boolean;
  aria: string;
  value: string;
  options: { value: string; text: string; hint?: string }[];
  onPick: (v: string) => void;
  chevron?: boolean;
  align?: "start" | "end";
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={aria}
        className={cn(pillClass, active && "bg-ink text-shell hover:bg-ink hover:opacity-90")}
      >
        <Icon aria-hidden className="size-4" />
        <span className="max-w-[180px] truncate">{label}</span>
        {chevron && <ChevronDown aria-hidden className="size-4" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        sideOffset={8}
        className={cn(menuClass, "max-h-[min(420px,70dvh)]")}
      >
        <DropdownMenuRadioGroup value={value} onValueChange={onPick}>
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value} className={cn(itemClass, "pr-9")}>
              <span className="min-w-0 flex-1">
                <span className={cn("block", o.value === value && "font-semibold")}>{o.text}</span>
                {o.hint && <span className="text-mute block text-xs">{o.hint}</span>}
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
