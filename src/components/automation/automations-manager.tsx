"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";

import { AiButton } from "@/components/assist/input-views";
import { useVocabulary } from "@/components/industry/industry-provider";
import { CompassMark } from "@/components/shared/compass-mark";
import { notify } from "@/components/feedback/notify";
import { Switch } from "@/components/ui/switch";
import type { DraftRule } from "@/modules/automation/draft";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { DataTable, type Column } from "@/components/shared/data-table";
import {
  DockedDrawer,
  DockedSplit,
  DrawerActions,
  useOpenParam,
} from "@/components/shared/docked-drawer";
import { EmptyState, ErrorState, GhostRows } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { useFormat } from "@/components/shared/organisation-locale";
import { cn } from "@/lib/utils";
import { withArticle } from "@/modules/industry/service";
import { sectorName, sectorNames } from "@/modules/sectors/service";
import { DEFAULT_SECTORS } from "@/modules/sectors/types";
import {
  addPresetRuleAction,
  addStarterRulesAction,
  createRuleAction,
  deleteRuleAction,
  draftRuleAction,
  listRuleRunsAction,
  setRuleEnabledAction,
  updateRuleAction,
} from "@/modules/automation/actions";
import {
  ACTIONS,
  CONDITIONS,
  CONDITIONS_FOR,
  LEAD_TRIGGERS,
  TARGET_LABEL,
  TRIGGERS,
  TRIGGERS_WITH_DAYS,
  ruleSummary,
  ruleWords,
  triggerText,
  type ActionKey,
  type RulePreset,
  type RuleWords,
  type TriggerKey,
} from "@/modules/automation/service";
import {
  MAX_ACTIONS_PER_RULE,
  type RuleOptions,
  type RuleView,
  type RunView,
} from "@/modules/automation/types";
import { CHANNEL_LABEL } from "@/modules/pipeline/intake/types";
import { useStageConfig } from "@/components/pipeline/stage-settings";
import { stageName } from "@/modules/pipeline/service";
import { LEAD_STATUS_LABEL, type StageConfig } from "@/modules/pipeline/types";

const GRADE_LABEL: Record<string, string> = {
  PLATINUM: "Platinum",
  GOLD: "Gold",
  SILVER: "Silver",
  BRONZE: "Bronze",
};

const DEFAULT_SECTOR_NAMES = sectorNames(DEFAULT_SECTORS);

/** A chip's label for a condition value. */
function optionLabel(
  key: string,
  value: string,
  options: RuleOptions,
  stages: StageConfig,
): string {
  switch (key) {
    case "grades":
      return GRADE_LABEL[value] ?? value;
    case "stages":
      return stageName(stages, value);
    case "sectors":
      return sectorName(DEFAULT_SECTOR_NAMES, value);
    case "channels":
      return CHANNEL_LABEL[value as keyof typeof CHANNEL_LABEL] ?? value;
    case "leadStatuses":
      return LEAD_STATUS_LABEL[value as keyof typeof LEAD_STATUS_LABEL] ?? value;
    case "ownerIds":
      return options.owners.find((o) => o.id === value)?.name ?? "Someone who left";
    default:
      return value;
  }
}

/** The rules list: the trigger reads with the rule's own days, in the organisation's words. */
const columnsFor = (words: RuleWords): Column<RuleView>[] => [
  {
    key: "name",
    header: "Rule",
    cell: (r) => (
      <span className="min-w-0 leading-tight">
        <span data-rule-name className="block md:truncate">
          {r.name}
        </span>
        <span data-rule-trigger className="text-mute block text-xs font-normal md:truncate">
          {triggerText(r.trigger, words, r.conditions.days)}
        </span>
      </span>
    ),
  },
  {
    key: "actions",
    header: "Does",
    lowPriority: true,
    // whitespace-normal: the phone card's cell would cut "Create a task for the owner" short.
    cell: (r) => (
      <span className="whitespace-normal">
        {r.actions.length === 1
          ? (ACTIONS.find((a) => a.key === r.actions[0]!.type)?.label ?? "1 action")
          : `${r.actions.length} actions`}
      </span>
    ),
  },
  {
    key: "last",
    header: "Last run",
    lowPriority: true,
    cell: (r) => <LastRun at={r.lastRunAt} />,
  },
  {
    key: "status",
    header: "Status",
    cell: (r) => <RowSwitch key={`${r.id}-${r.enabled}`} rule={r} />,
  },
];

/**
 * Page review: each rule switches on and off from the list, saved at once and audited like the
 * switch in its drawer. A click here never opens the row.
 */
function RowSwitch({ rule }: { rule: RuleView }) {
  const router = useRouter();
  const [on, setOn] = useState(rule.enabled);
  const [busy, start] = useTransition();
  const toggle = (next: boolean) => {
    setOn(next);
    start(async () => {
      const res = await setRuleEnabledAction(rule.id, next);
      if (!res.ok) {
        setOn(!next);
        notify.error(res.error.message);
        return;
      }
      notify.success(res.data ? `${rule.name} switched on` : `${rule.name} switched off`);
      router.refresh();
    });
  };
  return (
    <span
      data-rule-switch
      className="inline-flex items-center gap-2"
      onClick={(e) => e.stopPropagation()}
    >
      <Switch
        checked={on}
        disabled={busy}
        onCheckedChange={toggle}
        aria-label={`Run ${rule.name}`}
      />
      <span aria-hidden className="text-[13px]">
        {on ? "On" : "Off"}
      </span>
    </span>
  );
}

/**
 * Workflow automation (E14-05): managers and admins build "when this happens, do that" rules
 * from fixed lists, switch them on, and read what each did. On /automations, and in Settings
 * for admins.
 */
export function AutomationsManager({
  rules,
  options,
  presets = [],
}: {
  rules: RuleView[] | "error";
  options: RuleOptions;
  /** Page review: the organisation's ready-made rules, each added in one click. */
  presets?: RulePreset[];
}) {
  const router = useRouter();
  const words = ruleWords(useVocabulary());
  const [openId, setOpenId] = useOpenParam();
  const [adding, startAdding] = useTransition();
  // E21-07: a rule Brutus drafted from the admin's words, waiting in the form for review.
  const [draft, setDraft] = useState<{ rule: DraftRule; at: number } | null>(null);

  if (rules === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the rules" onRetry={() => router.refresh()} />
      </section>
    );
  }
  const current = rules.find((r) => r.id === openId) ?? null;
  const have = new Set(rules.map((r) => r.name.toLowerCase()));
  const offered = presets.filter((p) => !have.has(p.name.toLowerCase()));

  function addAll() {
    startAdding(async () => {
      const res = await addStarterRulesAction();
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(
        res.data === 0
          ? "The ready-made rules are already here"
          : `${res.data} ready-made ${res.data === 1 ? "rule" : "rules"} added, switched off`,
      );
      router.refresh();
    });
  }

  return (
    <DockedSplit>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <section className="bg-card rounded-card min-w-0 p-4 md:p-[26px]">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-mute text-sm">
              {rules.length} {rules.length === 1 ? "rule" : "rules"},{" "}
              {rules.filter((r) => r.enabled).length} on. A rule runs after the change it reacts to
              and never blocks it.
            </p>
            <AppButton variant="hero" icon={Plus} onClick={() => setOpenId("new")}>
              New rule
            </AppButton>
          </div>
          {rules.length === 0 ? (
            <EmptyState
              title="No rules yet"
              text={`A rule does routine follow-up for you: a task when ${withArticle(words.lead)} arrives, a nudge when ${withArticle(words.deal)} goes quiet. ${offered.length > 0 ? "Add a ready-made one below (added switched off) or build your own." : "Build your own: it starts switched off."}`}
              actions={
                <AppButton variant="secondary" onClick={() => setOpenId("new")}>
                  Build my own
                </AppButton>
              }
            />
          ) : (
            <DataTable
              label="Rules"
              rows={rules}
              columns={columnsFor(words)}
              getRowId={(r) => r.id}
              openId={openId}
              onRowClick={(r) => setOpenId(r.id)}
              compact={!!openId}
            />
          )}
        </section>
        {offered.length > 0 && (
          <ReadyMade presets={offered} words={words} onAddAll={addAll} addingAll={adding} />
        )}
      </div>
      <DockedDrawer
        open={!!openId}
        onClose={() => {
          setDraft(null);
          setOpenId(null);
        }}
        title={openId === "new" ? "New rule" : (current?.name ?? "Rule")}
        subtitle={current ? (current.enabled ? "On" : "Off") : undefined}
      >
        {openId === "new" || current ? (
          <>
            {current && <RuleSwitch key={`${current.id}-${current.enabled}`} rule={current} />}
            {!current && <DescribeRule onDraft={(rule) => setDraft({ rule, at: Date.now() })} />}
            <RuleForm
              key={current ? `${current.id}-${current.updatedAt}` : `new-${draft?.at ?? 0}`}
              rule={current}
              draft={current ? null : (draft?.rule ?? null)}
              options={options}
              onDone={() => setOpenId(null)}
            />
            {current && <RunLog key={`${current.id}-${current.lastRunAt}`} ruleId={current.id} />}
          </>
        ) : (
          openId && (
            <EmptyState
              title="Rule not available"
              text="It may have been deleted."
              actions={null}
            />
          )
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

function RuleSwitch({ rule }: { rule: RuleView }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  return (
    <div className="bg-soft mb-2 flex flex-wrap items-center justify-between gap-2 rounded-[18px] px-4 py-3">
      <span className="text-sm">
        {rule.enabled
          ? "This rule is on and runs on every matching change."
          : "This rule is off: nothing runs until you switch it on."}
      </span>
      <AppButton
        size="sm"
        variant={rule.enabled ? "secondary" : "primary"}
        loading={busy}
        onClick={() =>
          start(async () => {
            const res = await setRuleEnabledAction(rule.id, !rule.enabled);
            if (!res.ok) {
              notify.error(res.error.message);
              return;
            }
            notify.success(res.data ? "Rule switched on" : "Rule switched off");
            router.refresh();
          })
        }
      >
        {rule.enabled ? "Switch off" : "Switch on"}
      </AppButton>
    </div>
  );
}

/**
 * Page review: the organisation's ready-made rules that are not in its list yet, each added in
 * one click, switched off, with Switch on in the toast that confirms it.
 */
function ReadyMade({
  presets,
  words,
  onAddAll,
  addingAll,
}: {
  presets: RulePreset[];
  words: RuleWords;
  onAddAll: () => void;
  addingAll: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();

  function switchOn(id: string, name: string) {
    void setRuleEnabledAction(id, true).then((res) => {
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(`${name} switched on`);
      router.refresh();
    });
  }

  function add(preset: RulePreset) {
    setBusy(preset.key);
    start(async () => {
      const res = await addPresetRuleAction(preset.key);
      setBusy(null);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      const { id, name } = res.data;
      notify.success(`${name} added, switched off`, {
        action: { label: "Switch on", onClick: () => switchOn(id, name) },
      });
      router.refresh();
    });
  }

  return (
    <section
      aria-labelledby="ready-made-rules"
      className="bg-card rounded-card min-w-0 p-4 md:p-[26px]"
    >
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="ready-made-rules" className="text-base font-semibold">
            Ready-made rules
          </h2>
          <p className="text-mute text-sm">
            Each is added switched off, so nothing runs until you switch it on.
          </p>
        </div>
        {presets.length > 1 && (
          <AppButton variant="tertiary" size="sm" onClick={onAddAll} loading={addingAll}>
            {`Add all ${presets.length}`}
          </AppButton>
        )}
      </div>
      <ul className="grid gap-2 md:grid-cols-2">
        {presets.map((p) => (
          <li
            key={p.key}
            data-preset={p.key}
            className="bg-soft flex items-start justify-between gap-3 rounded-[18px] px-4 py-3.5"
          >
            <div className="min-w-0">
              <p className="text-sm font-semibold">{p.name}</p>
              <p className="text-mute mt-0.5 text-[13px] leading-snug">{ruleSummary(p, words)}</p>
            </div>
            <AppButton
              variant="secondary"
              size="sm"
              icon={Plus}
              loading={busy === p.key}
              disabled={busy !== null && busy !== p.key}
              onClick={() => add(p)}
              aria-label={`Add ${p.name}`}
            >
              Add
            </AppButton>
          </li>
        ))}
      </ul>
    </section>
  );
}

type ActionDraft = {
  type: ActionKey;
  title: string;
  dueInDays: string;
  who: "OWNER" | "MANAGER";
  message: string;
  userId: string;
  status: string;
  templateId: string;
};

const blankAction = (type: ActionKey = "CREATE_TASK"): ActionDraft => ({
  type,
  title: "",
  dueInDays: "1",
  who: "OWNER",
  message: "",
  userId: "",
  status: "QUALIFIED",
  templateId: "",
});

function draftOf(a: RuleView["actions"][number]): ActionDraft {
  const d = blankAction(a.type);
  if (a.type === "CREATE_TASK") return { ...d, title: a.title, dueInDays: String(a.dueInDays) };
  if (a.type === "NOTIFY") return { ...d, who: a.who, message: a.message };
  if (a.type === "ASSIGN_OWNER") return { ...d, userId: a.userId };
  if (a.type === "SET_LEAD_STATUS") return { ...d, status: a.status };
  return { ...d, templateId: a.templateId };
}

function payloadOf(a: ActionDraft) {
  switch (a.type) {
    case "CREATE_TASK":
      return { type: a.type, title: a.title, dueInDays: a.dueInDays };
    case "NOTIFY":
      return { type: a.type, who: a.who, message: a.message };
    case "ASSIGN_OWNER":
      return { type: a.type, userId: a.userId };
    case "SET_LEAD_STATUS":
      return { type: a.type, status: a.status };
    case "SEND_TEMPLATE":
      return { type: a.type, templateId: a.templateId };
  }
}

/** When a rule last ran, in the organisation's time zone (E12-16). */
function LastRun({ at }: { at: Date | string | null }) {
  const fmt = useFormat();
  return <>{at ? fmt.dateTime(at) : "Not yet"}</>;
}

const FIX_TOAST = "rule-form-errors";
const SELECT =
  "bg-soft focus:bg-card focus:border-ink h-[46px] w-full rounded-full border-[1.5px] border-transparent px-4 text-sm font-normal outline-none";

function RuleForm({
  rule,
  draft = null,
  options,
  onDone,
}: {
  rule: RuleView | null;
  /** E21-07: Brutus's draft, to start a new rule from. */
  draft?: DraftRule | null;
  options: RuleOptions;
  onDone: () => void;
}) {
  const router = useRouter();
  const fmt = useFormat();
  const words = ruleWords(useVocabulary());
  // E12-17: the organisation's own stages are what a rule can filter on.
  const stages = useStageConfig();
  const form = useRef<HTMLFormElement>(null);
  const seed = rule ?? draft;
  const [name, setName] = useState(seed?.name ?? "");
  const [trigger, setTrigger] = useState<TriggerKey>(seed?.trigger ?? "LEAD_CREATED");
  const [days, setDays] = useState(seed?.conditions.days ? String(seed.conditions.days) : "14");
  const [picked, setPicked] = useState<Record<string, string[]>>({
    grades: seed?.conditions.grades ?? [],
    stages: seed?.conditions.stages ?? [],
    sectors: seed?.conditions.sectors ?? [],
    channels: seed?.conditions.channels ?? [],
    leadStatuses: seed?.conditions.leadStatuses ?? [],
    ownerIds: seed?.conditions.ownerIds ?? [],
  });
  const [minAmount, setMinAmount] = useState(
    typeof seed?.conditions.minAmount === "number"
      ? String(fmt.valueMajor(seed.conditions.minAmount))
      : "",
  );
  const [actions, setActions] = useState<ActionDraft[]>(
    seed?.actions.length ? seed.actions.map(draftOf) : [blankAction()],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [saving, start] = useTransition();
  const [deleting, startDelete] = useTransition();

  const allowed = CONDITIONS_FOR[trigger];
  const leadOnly = LEAD_TRIGGERS.includes(trigger);
  const actionChoices = ACTIONS.filter(
    (a) => leadOnly || (a.key !== "SET_LEAD_STATUS" && a.key !== "SEND_TEMPLATE"),
  );

  function clear(key: string) {
    if (!Object.keys(errors).some((k) => k === key || k.startsWith(`${key}.`))) return;
    setErrors((cur) =>
      Object.fromEntries(
        Object.entries(cur).filter(([k]) => k !== key && !k.startsWith(`${key}.`)),
      ),
    );
    notify.dismiss(FIX_TOAST);
  }

  function toggle(key: string, value: string) {
    setPicked((cur) => {
      const list = cur[key] ?? [];
      return {
        ...cur,
        [key]: list.includes(value) ? list.filter((v) => v !== value) : [...list, value],
      };
    });
    clear(`conditions.${key}`);
  }

  function setAction(i: number, patch: Partial<ActionDraft>) {
    setActions((cur) => cur.map((a, j) => (j === i ? { ...a, ...patch } : a)));
    clear(`actions.${i}`);
    clear("actions");
  }

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const conditions: Record<string, unknown> = {};
    for (const key of allowed) {
      if (key === "minAmount") conditions.minAmount = minAmount;
      else conditions[key] = picked[key] ?? [];
    }
    const input = {
      name,
      trigger,
      days: TRIGGERS_WITH_DAYS.includes(trigger) ? days : "",
      conditions,
      actions: actions.map(payloadOf),
    };
    start(async () => {
      const res = rule ? await updateRuleAction(rule.id, input) : await createRuleAction(input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(rule ? "Rule saved" : "Rule added, switched off");
        router.refresh();
        if (rule) onDone();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields) {
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        const first = Object.keys(res.error.fields)[0];
        form.current?.querySelector<HTMLElement>(`[data-field="${first}"]`)?.focus();
      } else {
        notify.error(res.error.message);
      }
    });
  }

  function remove() {
    if (!rule) return;
    startDelete(async () => {
      const res = await deleteRuleAction(rule.id);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      setConfirming(false);
      notify.success("Rule deleted");
      router.refresh();
      onDone();
    });
  }

  const fieldError = (key: string) => errors[key];

  return (
    <form
      ref={form}
      aria-label={rule ? "Edit rule" : "New rule"}
      onSubmit={submit}
      noValidate
      className="flex flex-col gap-1"
    >
      <PillField
        name="name"
        data-field="name"
        label="Name"
        maxLength={80}
        value={name}
        onChange={(e) => {
          setName(e.target.value);
          clear("name");
        }}
        error={fieldError("name")}
        autoFocus={!rule}
      />

      <h3 className="pt-4 pl-2 text-[13px] font-semibold">When</h3>
      <label className="flex flex-col gap-1.5">
        <span className="sr-only">When this happens</span>
        <select
          data-field="trigger"
          aria-label="When this happens"
          value={trigger}
          onChange={(e) => {
            setTrigger(e.target.value as TriggerKey);
            clear("trigger");
            clear("days");
            clear("actions");
          }}
          className={SELECT}
        >
          {TRIGGERS.map((t) => (
            <option key={t.key} value={t.key}>
              {triggerText(t.key, words)}
            </option>
          ))}
        </select>
      </label>
      {TRIGGERS_WITH_DAYS.includes(trigger) && (
        <PillField
          name="days"
          data-field="days"
          label={trigger === "DEAL_IDLE" ? "Days without activity" : "Days before the renewal"}
          inputMode="numeric"
          value={days}
          onChange={(e) => {
            setDays(e.target.value);
            clear("days");
          }}
          error={fieldError("days")}
        />
      )}

      <h3 className="pt-4 pl-2 text-[13px] font-semibold">Only if (optional)</h3>
      <p className="text-mute pl-2 text-xs">
        Leave a list empty to match any. Every list you fill must match.
      </p>
      {allowed.map((key) => {
        const def = CONDITIONS.find((c) => c.key === key)!;
        if (key === "minAmount") {
          return (
            <PillField
              key={key}
              name="minAmount"
              data-field="conditions.minAmount"
              label={
                fmt.counts
                  ? `${fmt.unit?.many ?? "Count"} at least`
                  : `Amount at least (${fmt.symbol})`
              }
              inputMode="decimal"
              value={minAmount}
              onChange={(e) => {
                setMinAmount(e.target.value);
                clear("conditions.minAmount");
              }}
              error={fieldError("conditions.minAmount")}
            />
          );
        }
        const values: string[] =
          key === "ownerIds"
            ? options.owners.map((o) => o.id)
            : key === "stages"
              ? stages.map((s) => s.stage)
              : [...def.options];
        return (
          <fieldset key={key} className="flex flex-col gap-1.5 pt-2">
            <legend className="pb-1 pl-2 text-xs font-semibold">{def.label}</legend>
            <div className="flex flex-wrap gap-1.5">
              {values.map((v) => {
                const on = (picked[key] ?? []).includes(v);
                return (
                  <button
                    key={v}
                    type="button"
                    aria-pressed={on}
                    onClick={() => toggle(key, v)}
                    className={cn(
                      "rounded-full border px-3 py-1.5 text-xs font-semibold transition-colors",
                      on ? "bg-ink text-shell border-ink" : "border-line bg-card hover:border-ink",
                    )}
                  >
                    {optionLabel(key, v, options, stages)}
                  </button>
                );
              })}
            </div>
            {fieldError(`conditions.${key}`) && (
              <span className="text-danger pl-2 text-xs">{fieldError(`conditions.${key}`)}</span>
            )}
          </fieldset>
        );
      })}

      <h3 className="pt-4 pl-2 text-[13px] font-semibold">Do</h3>
      <p className="text-mute pl-2 text-xs">Actions act on {TARGET_LABEL[trigger]}.</p>
      <ol className="flex flex-col gap-2">
        {actions.map((a, i) => (
          <li key={i} className="border-line flex flex-col gap-1 rounded-[18px] border p-3">
            <div className="flex items-center gap-2">
              <select
                data-field={`actions.${i}.type`}
                aria-label={`Action ${i + 1}`}
                value={a.type}
                onChange={(e) => setAction(i, { type: e.target.value as ActionKey })}
                className={SELECT}
              >
                {actionChoices.map((c) => (
                  <option key={c.key} value={c.key}>
                    {c.label}
                  </option>
                ))}
                {!actionChoices.some((c) => c.key === a.type) && (
                  <option value={a.type}>{ACTIONS.find((c) => c.key === a.type)?.label}</option>
                )}
              </select>
              {actions.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove action ${i + 1}`}
                  onClick={() => {
                    setActions((cur) => cur.filter((_, j) => j !== i));
                    clear("actions");
                  }}
                  className="hover:bg-soft grid size-10 shrink-0 place-items-center rounded-full"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              )}
            </div>
            {fieldError(`actions.${i}.type`) && (
              <span className="text-danger pl-2 text-xs">{fieldError(`actions.${i}.type`)}</span>
            )}
            <ActionFields
              index={i}
              action={a}
              options={options}
              errors={errors}
              onChange={(patch) => setAction(i, patch)}
            />
          </li>
        ))}
      </ol>
      {fieldError("actions") && (
        <span className="text-danger pl-2 text-xs">{fieldError("actions")}</span>
      )}
      {actions.length < MAX_ACTIONS_PER_RULE && (
        <div className="pt-2">
          <AppButton
            type="button"
            size="sm"
            variant="tertiary"
            icon={Plus}
            onClick={() => setActions((cur) => [...cur, blankAction()])}
          >
            Add action
          </AppButton>
        </div>
      )}

      {rule && (
        <div className="pt-4">
          <AppButton
            type="button"
            size="sm"
            variant="tertiary"
            onClick={() => setConfirming(true)}
            disabled={deleting}
          >
            Delete rule
          </AppButton>
        </div>
      )}
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          {rule ? "Save rule" : "Add rule"}
        </AppButton>
      </DrawerActions>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={rule ? `Delete ${rule.name}?` : ""}
        description="It stops running and its run log goes with it. What it already did stays."
        actionLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={remove}
      />
    </form>
  );
}

function ActionFields({
  index,
  action,
  options,
  errors,
  onChange,
}: {
  index: number;
  action: ActionDraft;
  options: RuleOptions;
  errors: Record<string, string>;
  onChange: (patch: Partial<ActionDraft>) => void;
}) {
  const err = (f: string) => errors[`actions.${index}.${f}`];
  const select = (
    field: "who" | "userId" | "status" | "templateId",
    label: string,
    choices: { value: string; label: string }[],
    empty?: string,
  ) => (
    <label className="flex flex-col gap-1 pt-2 text-xs font-semibold">
      <span className={cn("pl-2", err(field) && "text-danger")}>{label}</span>
      <select
        data-field={`actions.${index}.${field}`}
        value={action[field]}
        onChange={(e) => onChange({ [field]: e.target.value } as Partial<ActionDraft>)}
        className={cn(SELECT, err(field) && "border-danger")}
      >
        {empty !== undefined && <option value="">{empty}</option>}
        {choices.map((c) => (
          <option key={c.value} value={c.value}>
            {c.label}
          </option>
        ))}
      </select>
      {err(field) && <span className="text-danger pl-2 font-normal">{err(field)}</span>}
    </label>
  );

  switch (action.type) {
    case "CREATE_TASK":
      return (
        <div className="grid gap-x-2 sm:grid-cols-[1fr_140px]">
          <PillField
            label="Task"
            data-field={`actions.${index}.title`}
            maxLength={140}
            value={action.title}
            onChange={(e) => onChange({ title: e.target.value })}
            error={err("title")}
          />
          <PillField
            label="Due in days"
            data-field={`actions.${index}.dueInDays`}
            inputMode="numeric"
            value={action.dueInDays}
            onChange={(e) => onChange({ dueInDays: e.target.value })}
            error={err("dueInDays")}
          />
        </div>
      );
    case "NOTIFY":
      return (
        <>
          {select("who", "Who is told", [
            { value: "OWNER", label: "The owner" },
            { value: "MANAGER", label: "The owner's manager" },
          ])}
          <PillField
            label="Message"
            data-field={`actions.${index}.message`}
            maxLength={200}
            value={action.message}
            onChange={(e) => onChange({ message: e.target.value })}
            error={err("message")}
          />
        </>
      );
    case "ASSIGN_OWNER":
      return select(
        "userId",
        "New owner",
        options.owners.map((o) => ({ value: o.id, label: o.name })),
        "Pick someone",
      );
    case "SET_LEAD_STATUS":
      return select(
        "status",
        "New status",
        (["NEW", "CONTACTED", "QUALIFIED", "DISQUALIFIED"] as const).map((s) => ({
          value: s,
          label: LEAD_STATUS_LABEL[s],
        })),
      );
    case "SEND_TEMPLATE":
      return options.templates.length ? (
        <>
          {select(
            "templateId",
            "SMS template",
            options.templates.map((t) => ({ value: t.id, label: t.name })),
            "Pick a template",
          )}
          <p className="text-mute pl-2 text-xs">
            Not sent to numbers on the do-not-contact list, or when a field has no value.
          </p>
        </>
      ) : (
        <p className="text-mute pt-2 pl-2 text-xs">
          There are no SMS templates yet.{" "}
          <Link href="/templates" className="text-ink font-semibold underline">
            Write one
          </Link>
          {err("templateId") && <span className="text-danger block">{err("templateId")}</span>}
        </p>
      );
  }
}

const RUN_STATUS: Record<RunView["status"], string> = {
  OK: "Done",
  FAILED: "Failed",
  SKIPPED: "Skipped",
};

/** The rule's newest runs: when, on which record, and what went wrong. */
function RunLog({ ruleId }: { ruleId: string }) {
  const fmt = useFormat();
  const [runs, setRuns] = useState<RunView[] | "loading" | "error">("loading");
  const [, start] = useTransition();

  const load = () => {
    setRuns("loading");
    start(async () => {
      const res = await listRuleRunsAction(ruleId);
      setRuns(res.ok ? res.data : "error");
    });
  };
  useEffect(load, [ruleId]);

  return (
    <section
      aria-label="Run log"
      className="border-line mt-4 flex flex-col gap-2 border-t pt-4 pb-4"
    >
      <h3 className="text-[13px] font-semibold">Last 20 runs</h3>
      {runs === "loading" && <GhostRows count={2} />}
      {runs === "error" && (
        <div role="alert" className="flex items-center gap-2 text-sm">
          The run log didn&apos;t load.
          <AppButton size="sm" variant="secondary" onClick={load}>
            Try again
          </AppButton>
        </div>
      )}
      {Array.isArray(runs) && runs.length === 0 && (
        <p className="text-mute text-sm">
          Nothing yet. Runs show here once the rule is on and a matching change happens.
        </p>
      )}
      {Array.isArray(runs) && runs.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {runs.map((r) => (
            <li
              key={r.id}
              className="bg-soft flex flex-col gap-0.5 rounded-2xl px-3.5 py-2.5 text-sm"
            >
              <span className="flex flex-wrap items-center gap-2">
                <Pill
                  strong={r.status === "OK"}
                  className={cn(r.status === "FAILED" && "border-danger text-danger")}
                >
                  {RUN_STATUS[r.status]}
                </Pill>
                {r.href ? (
                  <Link href={r.href} className="font-semibold underline-offset-2 hover:underline">
                    {r.label}
                  </Link>
                ) : (
                  <span className="font-semibold">{r.label}</span>
                )}
                <span className="text-mute ml-auto text-xs">{fmt.dateTime(r.at)}</span>
              </span>
              {r.error && <span className="text-mute text-xs">{r.error}</span>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * E21-07: say what should happen and Brutus drafts the rule below. The admin reads the steps,
 * changes anything in the form and saves it; it is added switched off.
 */
function DescribeRule({ onDraft }: { onDraft: (rule: DraftRule) => void }) {
  const [sentence, setSentence] = useState("");
  const [error, setError] = useState<string | undefined>();
  const [result, setResult] = useState<
    { steps: string[] } | { cannot: string } | { unavailable: true } | null
  >(null);
  const [pending, start] = useTransition();

  function draftIt() {
    start(async () => {
      const res = await draftRuleAction({ sentence });
      if (!res.ok) {
        setError(res.error.fields?.sentence ?? res.error.message);
        return;
      }
      setError(undefined);
      const d = res.data;
      if (d.kind === "rule") {
        setResult({ steps: d.steps });
        onDraft(d.rule);
      } else if (d.kind === "cannot") {
        setResult({ cannot: d.reason });
      } else {
        setResult({ unavailable: true });
      }
    });
  }

  return (
    <section
      aria-labelledby="describe-h"
      className="bg-main mb-4 flex flex-col gap-2 rounded-2xl p-4"
      data-testid="describe-rule"
    >
      <h3 id="describe-h" className="flex items-center gap-1.5 text-[15px] font-bold">
        <CompassMark className="size-4" /> Describe it to Brutus
      </h3>
      <label htmlFor="rule-sentence" className="text-mute text-sm">
        Say when it should happen and what to do. Brutus fills in the rule below for you to check.
      </label>
      <textarea
        id="rule-sentence"
        value={sentence}
        rows={2}
        maxLength={400}
        onChange={(e) => setSentence(e.target.value)}
        placeholder="For example: when someone new enquires, text them the welcome and have their owner call tomorrow"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? "rule-sentence-error" : undefined}
        className="bg-card focus:border-ink aria-invalid:border-danger rounded-2xl border-[1.5px] border-transparent px-4 py-3 text-[15px] outline-none"
      />
      {error && (
        <p id="rule-sentence-error" className="text-danger text-xs">
          {error}
        </p>
      )}
      <AiButton pending={pending} onClick={draftIt}>
        Draft the rule
      </AiButton>
      {result && "steps" in result && (
        <div role="status" className="bg-card rounded-2xl p-3 text-sm">
          <p className="mb-1 font-semibold">
            Brutus drafted this rule. Check it below, then add it:
          </p>
          <ol className="list-decimal pl-5" data-testid="rule-steps">
            {result.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
        </div>
      )}
      {result && "cannot" in result && (
        <p role="status" className="bg-card rounded-2xl p-3 text-sm">
          {`Brutus can't make that rule: ${result.cannot} You can still build a rule below.`}
        </p>
      )}
      {result && "unavailable" in result && (
        <p role="status" className="bg-card rounded-2xl p-3 text-sm">
          Brutus couldn&apos;t draft a rule from that just now. Build it below, or try saying it
          another way.
        </p>
      )}
    </section>
  );
}
