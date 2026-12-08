"use client";

import { useRef, useState, useTransition } from "react";
import { Info, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DataTable, type Column } from "@/components/shared/data-table";
import {
  DockedDrawer,
  DockedSplit,
  DrawerActions,
  useOpenParam,
} from "@/components/shared/docked-drawer";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { EmptyState, ErrorState, GhostRows, LoaderPill } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { Pill } from "@/components/shared/pills";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  createRuleAction,
  setRuleEnabledAction,
  updateRuleAction,
} from "@/modules/intelligence/rules/actions";
import type { RuleSettingsView } from "@/modules/intelligence/rules/queries";
import { describeConditions } from "@/modules/intelligence/rules/service";
import {
  ANY_PEER_PRODUCT,
  type RuleChoices,
  type RuleSetting,
} from "@/modules/intelligence/rules/types";

const SELECT =
  "bg-soft focus:border-ink focus:bg-card h-[50px] w-full min-w-0 rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none";

const pct = (p: number) => `${Math.round(p * 100)}%`;

type Names = { products: Map<string, string>; sectors: Map<string, string> };

/**
 * Settings, Recommendations (E12-20, ADMIN only): the organisation's own cross-sell rules. Each
 * names its own products, categories and sectors; Account 360, the whitespace matrix and the
 * insights run only the rules switched on here.
 */
export function RulesTab({ view }: { view: RuleSettingsView | "error" }) {
  const router = useRouter();
  const [openId, setOpenId] = useOpenParam();

  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="Couldn't load the recommendation rules"
          text="The server didn't respond. Your rules are safe: try again in a moment."
          onRetry={() => router.refresh()}
        />
      </section>
    );
  }
  const { rules, choices } = view;
  const names: Names = {
    products: new Map(choices.products.map((p) => [p.code, p.name])),
    sectors: new Map(choices.sectors.map((s) => [s.key, s.name])),
  };
  const current = rules.find((r) => r.id === openId) ?? null;
  const noProducts = choices.products.length === 0;
  const on = rules.filter((r) => r.enabled).length;

  const columns: Column<RuleSetting>[] = [
    {
      key: "recommend",
      header: "Recommend",
      cell: (r) => (
        <span className="min-w-0 leading-tight">
          <span className="block truncate" data-testid="rule-product">
            {r.recommend === ANY_PEER_PRODUCT
              ? "Any product peers have"
              : (names.products.get(r.recommend) ?? r.recommend)}
          </span>
          <span className="text-mute block truncate text-xs font-normal">
            Rule {r.number} · {r.reason}
          </span>
        </span>
      ),
    },
    {
      key: "when",
      header: "When the account",
      lowPriority: true,
      cell: (r) => <span className="text-sm">{describeConditions(r, names)}</span>,
    },
    { key: "p", header: "Base", numeric: true, cell: (r) => pct(r.probability) },
    {
      key: "status",
      header: "Status",
      cell: (r) =>
        r.problems.length ? (
          <Pill className="border-danger text-danger">Needs attention</Pill>
        ) : (
          <Pill strong={r.enabled}>{r.enabled ? "On" : "Off"}</Pill>
        ),
    },
  ];

  return (
    <DockedSplit>
      <section
        aria-labelledby="rules-heading"
        className="bg-card rounded-card flex min-w-0 flex-1 flex-col gap-4 p-4 md:p-[26px]"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id="rules-heading" className="text-lg font-semibold">
              Recommendation rules
            </h2>
            <p className="text-mute mt-1 max-w-[720px] text-sm leading-normal">
              When an account has some of your products and lacks another, a rule recommends it with
              a base probability and a reason. Account 360 and the whitespace matrix use only the
              rules switched on here. {rules.length > 0 && `${on} of ${rules.length} on.`}
            </p>
          </div>
          {!noProducts && (
            <AppButton variant="hero" icon={Plus} onClick={() => setOpenId("new")}>
              Add a rule
            </AppButton>
          )}
        </div>
        {noProducts ? (
          <EmptyState
            title="Add your products first"
            text="A rule recommends one of your products to accounts that have others. Add what you sell, then come back to add rules."
            actions={
              <Link
                href="/products?view=catalogue"
                className="bg-ink text-shell rounded-full px-4 py-2 text-sm font-semibold"
              >
                Go to products
              </Link>
            }
          />
        ) : rules.length === 0 ? (
          <EmptyState
            title="No recommendation rules yet"
            text="Until you add one, accounts get no cross-sell recommendations. Add a rule for a product your customers often buy next."
            actions={
              <AppButton icon={Plus} onClick={() => setOpenId("new")}>
                Add a rule
              </AppButton>
            }
          />
        ) : (
          <DataTable
            label="Recommendation rules"
            rows={rules}
            columns={columns}
            getRowId={(r) => r.id}
            openId={openId}
            onRowClick={(r) => setOpenId(r.id)}
            compact={!!openId}
          />
        )}
      </section>
      <DockedDrawer
        open={!!openId}
        onClose={() => setOpenId(null)}
        title={openId === "new" ? "New rule" : current ? `Rule ${current.number}` : "Rule"}
        subtitle={current ? current.reason : undefined}
      >
        {(openId === "new" && !noProducts) || current ? (
          <>
            {current && <RuleSwitch rule={current} />}
            <RuleForm
              key={current?.id ?? "new"}
              rule={current}
              choices={choices}
              onDone={() => setOpenId(null)}
            />
          </>
        ) : (
          openId && (
            <EmptyState
              title="Rule not available"
              text="It may have been changed by someone else. Reload the page."
              actions={null}
            />
          )
        )}
      </DockedDrawer>
    </DockedSplit>
  );
}

/** On or off, saved at once: off, the recommender ignores the rule. */
function RuleSwitch({ rule }: { rule: RuleSetting }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const toggle = (enabled: boolean) =>
    start(async () => {
      const res = await setRuleEnabledAction(rule.id, enabled);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success(
        enabled ? `Rule ${rule.number} switched on` : `Rule ${rule.number} switched off`,
      );
      router.refresh();
    });
  return (
    <div className="bg-soft mb-2 flex flex-col gap-2 rounded-[20px] px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={`rule-${rule.id}-on`} className="text-sm font-semibold">
          {rule.enabled ? "This rule is on" : "This rule is off"}
        </label>
        <Switch
          id={`rule-${rule.id}-on`}
          checked={rule.enabled}
          disabled={busy}
          onCheckedChange={toggle}
        />
      </div>
      {rule.problems.map((p) => (
        <p key={p} className="text-danger flex items-start gap-1.5 text-[13px] font-medium">
          <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          {p} It recommends nothing until you fix it.
        </p>
      ))}
    </div>
  );
}

const FIX_TOAST = "rule-form-errors";

/** A form row of checkboxes: products the account must have, or sectors it must be in. */
function CheckList({
  legend,
  name,
  options,
  value,
  onChange,
  error,
  help,
}: {
  legend: string;
  name: string;
  options: { value: string; label: string }[];
  value: string[];
  onChange: (next: string[]) => void;
  error?: string;
  help: string;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5 pt-3" aria-describedby={`${name}-note`}>
      <legend className={cn("pb-1.5 text-[13px] font-semibold", error && "text-danger")}>
        {legend}
      </legend>
      <div className="flex flex-wrap gap-2" data-testid={`rule-${name}`}>
        {options.map((o) => {
          const id = `rule-${name}-${o.value}`;
          const on = value.includes(o.value);
          return (
            <label
              key={o.value}
              htmlFor={id}
              className={cn(
                "bg-soft flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-3.5 text-sm",
                on && "bg-ink/10",
              )}
            >
              <KitCheckbox
                id={id}
                checked={on}
                onChange={() =>
                  onChange(on ? value.filter((v) => v !== o.value) : [...value, o.value])
                }
              />
              {o.label}
            </label>
          );
        })}
      </div>
      <p
        id={`${name}-note`}
        className={cn("flex items-center gap-1 pl-1 text-xs", error ? "text-danger" : "text-mute")}
      >
        {error && <Info className="size-3.5 shrink-0" aria-hidden />}
        {error ?? help}
      </p>
    </fieldset>
  );
}

function RuleForm({
  rule,
  choices,
  onDone,
}: {
  rule: RuleSetting | null;
  choices: RuleChoices;
  onDone: () => void;
}) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const [recommend, setRecommend] = useState(rule?.recommend ?? choices.products[0]?.code ?? "");
  const [has, setHas] = useState<string[]>(rule?.has ?? []);
  const [sectors, setSectors] = useState<string[]>(rule?.sectors ?? []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  const peers = recommend === ANY_PEER_PRODUCT;

  const clear = (...names: string[]) => {
    if (!names.some((n) => n in errors)) return;
    setErrors((all) => Object.fromEntries(Object.entries(all).filter(([k]) => !names.includes(k))));
    notify.dismiss(FIX_TOAST);
  };

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    const number = (text: string | undefined) =>
      text === undefined || text.trim() === "" ? null : Number(text.replace(/[%\s]/g, ""));
    const percent = (text: string | undefined) => {
      const n = number(text);
      return n === null ? null : n / 100;
    };
    const input = {
      recommend,
      has: peers ? [] : has.filter((c) => c !== recommend),
      hasCategory: peers ? null : data.hasCategory || null,
      sectors,
      minSites: peers ? null : number(data.minSites),
      peerAdoptionAbove: peers ? percent(data.peerAdoptionAbove) : null,
      probability: percent(data.probability) ?? Number.NaN,
      reason: data.reason ?? "",
      enabled: rule?.enabled ?? true,
    };
    start(async () => {
      const res = rule ? await updateRuleAction(rule.id, input) : await createRuleAction(input);
      if (res.ok) {
        notify.dismiss(FIX_TOAST);
        notify.success(rule ? `Rule ${res.data.number} saved` : `Rule ${res.data.number} added`);
        router.refresh();
        onDone();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (res.error.fields && Object.keys(res.error.fields).length) {
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        setTimeout(
          () =>
            form.current
              ?.querySelector<HTMLElement>("[aria-invalid=true], fieldset .text-danger")
              ?.scrollIntoView({ block: "center" }),
          50,
        );
        form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
      } else {
        notify.error(res.error.message);
      }
    });
  }

  const productOptions = choices.products
    .filter((p) => p.code !== recommend)
    .map((p) => ({ value: p.code, label: p.name }));
  const sectorOptions = choices.sectors
    .filter((s) => !s.archived || sectors.includes(s.key))
    .map((s) => ({ value: s.key, label: s.archived ? `${s.name} (archived)` : s.name }));

  return (
    <form
      ref={form}
      aria-label={rule ? `Edit rule ${rule.number}` : "New rule"}
      onSubmit={submit}
      onChange={(e) => {
        const name = e.target instanceof HTMLElement ? (e.target.getAttribute("name") ?? "") : "";
        if (name) clear(name);
      }}
      noValidate
      className="flex flex-col gap-1"
    >
      <label className="flex flex-col gap-1.5 pt-3">
        <span className={cn("text-[13px] font-semibold", errors.recommend && "text-danger")}>
          Recommend
        </span>
        <select
          name="recommend"
          value={recommend}
          aria-invalid={errors.recommend ? true : undefined}
          onChange={(e) => {
            setRecommend(e.target.value);
            setHas((all) => all.filter((c) => c !== e.target.value));
            clear("recommend", "has", "peerAdoptionAbove");
          }}
          className={cn(SELECT, errors.recommend && "border-danger")}
        >
          {choices.products.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name} ({p.code})
            </option>
          ))}
          <option value={ANY_PEER_PRODUCT}>Any product its sector peers have adopted</option>
        </select>
        {errors.recommend && <span className="text-danger pl-1 text-xs">{errors.recommend}</span>}
      </label>
      <p className="text-mute pt-1 pl-1 text-xs">Only to accounts that do not have it yet.</p>

      {peers ? (
        <PillField
          name="peerAdoptionAbove"
          label="Share of sector peers that have it, more than (%)"
          inputMode="decimal"
          defaultValue={String(Math.round((rule?.peerAdoptionAbove ?? 0.6) * 100))}
          error={errors.peerAdoptionAbove}
        />
      ) : (
        <>
          <CheckList
            legend="The account already has"
            name="has"
            options={productOptions}
            value={has}
            onChange={(next) => {
              setHas(next);
              clear("has");
            }}
            error={errors.has}
            help="All of the products ticked. Leave all unticked to use the conditions below instead."
          />
          <label className="flex flex-col gap-1.5 pt-3">
            <span className={cn("text-[13px] font-semibold", errors.hasCategory && "text-danger")}>
              Or any product in this category
            </span>
            <select
              name="hasCategory"
              defaultValue={rule?.hasCategory ?? ""}
              aria-invalid={errors.hasCategory ? true : undefined}
              className={cn(SELECT, errors.hasCategory && "border-danger")}
            >
              <option value="">No category condition</option>
              {[
                ...choices.categories,
                ...(rule?.hasCategory && !choices.categories.includes(rule.hasCategory)
                  ? [rule.hasCategory]
                  : []),
              ].map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            {errors.hasCategory && (
              <span className="text-danger pl-1 text-xs">{errors.hasCategory}</span>
            )}
          </label>
          <PillField
            name="minSites"
            label="At least this many sites (optional)"
            inputMode="numeric"
            defaultValue={rule && rule.minSites !== null ? String(rule.minSites) : undefined}
            error={errors.minSites}
          />
        </>
      )}

      <CheckList
        legend="In these sectors"
        name="sectors"
        options={sectorOptions}
        value={sectors}
        onChange={(next) => {
          setSectors(next);
          clear("sectors", "has");
        }}
        error={errors.sectors}
        help="Leave all unticked for every sector."
      />

      <div className="grid gap-x-3 sm:grid-cols-[160px_1fr]">
        <PillField
          name="probability"
          label="Base probability (%)"
          inputMode="decimal"
          defaultValue={rule ? String(Math.round(rule.probability * 100)) : "40"}
          error={errors.probability}
          help="5 to 95"
        />
        <PillField
          name="reason"
          label="Reason shown to reps"
          maxLength={120}
          defaultValue={rule?.reason}
          error={errors.reason}
        />
      </div>
      <DrawerActions>
        <AppButton type="button" variant="secondary" onClick={onDone} disabled={saving}>
          Cancel
        </AppButton>
        <AppButton type="submit" loading={saving}>
          {rule ? "Save rule" : "Add rule"}
        </AppButton>
      </DrawerActions>
    </form>
  );
}

/** While the rules are read: the card with placeholder rows. */
export function RulesLoading() {
  return (
    <section
      aria-busy
      className="bg-card rounded-card flex flex-col items-start gap-4 p-4 md:p-[26px]"
    >
      <LoaderPill label="Loading recommendation rules" />
      <div className="w-full">
        <GhostRows count={6} />
      </div>
    </section>
  );
}
