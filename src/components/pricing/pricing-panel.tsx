"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { GhostRows } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { useFormat } from "@/components/shared/organisation-locale";
import type { Formatter } from "@/lib/format";
import { toMinorUnits } from "@/lib/money";
import { cn } from "@/lib/utils";
import {
  deletePriceRuleAction,
  getProductPricingAction,
  savePriceRuleAction,
  setSetupFeeAction,
} from "@/modules/pricing/actions";
import type { ProductPricing } from "@/modules/pricing/queries";
import {
  RULE_KINDS,
  priceQuoteLine,
  type RuleConfig,
  type RuleKind,
} from "@/modules/pricing/service";

/** Minor units as the amount a person types, in the organisation's currency (E12-16). */
const kw = (fmt: Formatter, minor: number) => String(fmt.major(minor));
const pc = (bps: number) => String(bps / 100);

/** One line on what a saved rule does. */
function summary(rule: RuleConfig, names: Map<string, string>, fmt: Formatter): string {
  switch (rule.kind) {
    case "TIER":
      return rule.tiers.map((t) => `${t.minQty}+ at ${fmt.money(t.unitPrice)}`).join(", ");
    case "TERM":
      return rule.steps.map((s) => `${s.minMonths}+ months ${pc(s.bps)}% off`).join(", ");
    case "VOLUME":
      return `${pc(rule.bps)}% off from ${fmt.money(rule.minTotal)}`;
    case "BUNDLE":
      return `${pc(rule.bps)}% off with ${rule.withCodes.map((c) => names.get(c) ?? c).join(" and ")}`;
  }
}

/**
 * Pricing (E15-03) in the product drawer: setup fee, one rule of each kind, and a worked
 * example that prices a line the way a quote will, so an admin sees the effect before saving.
 */
export function PricingPanel({ code }: { code: string }) {
  const [data, setData] = useState<ProductPricing | "loading" | "error">("loading");
  const [, start] = useTransition();

  const load = () => {
    start(async () => {
      const res = await getProductPricingAction(code);
      setData(res.ok ? res.data : "error");
    });
  };
  useEffect(load, [code]);

  if (data === "loading") {
    return (
      <section aria-label="Pricing" className="border-line mt-4 border-t pt-4">
        <GhostRows count={2} />
      </section>
    );
  }
  if (data === "error") {
    return (
      <section aria-label="Pricing" role="alert" className="border-line mt-4 border-t pt-4 text-sm">
        Pricing didn&apos;t load.{" "}
        <AppButton size="sm" variant="secondary" onClick={load}>
          Try again
        </AppButton>
      </section>
    );
  }
  return <Pricing data={data} onChanged={load} />;
}

function Pricing({ data, onChanged }: { data: ProductPricing; onChanged: () => void }) {
  const fmt = useFormat();
  const names = new Map(data.catalogue.map((p) => [p.code, p.name]));
  const [editing, setEditing] = useState<RuleKind | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<RuleKind, RuleConfig>>>({});

  // The example uses the saved rules, with the one being edited swapped for its draft.
  const rules = RULE_KINDS.flatMap(({ kind }) => {
    const draft = editing === kind ? drafts[kind] : undefined;
    const saved = data.rules.find((r) => r.config.kind === kind)?.config;
    const rule = draft ?? saved;
    return rule ? [rule] : [];
  });

  return (
    <section
      aria-label="Pricing"
      className="border-line mt-4 flex flex-col gap-3 border-t pt-4 pb-4"
    >
      <div>
        <h3 className="text-base font-semibold">Pricing</h3>
        <p className="text-mute text-sm">
          List price {fmt.money(data.product.listPrice)} a unit a year. Rules apply in this order;
          quotes show each one and what it took off.
        </p>
      </div>
      <SetupFee code={data.product.code} fee={data.product.setupFee} onSaved={onChanged} />
      {RULE_KINDS.map(({ kind, label, help }) => {
        const saved = data.rules.find((r) => r.config.kind === kind);
        return (
          <div key={kind} className="border-line rounded-[18px] border p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h4 className="text-sm font-semibold">{label}</h4>
                <p className="text-mute text-xs">
                  {saved ? summary(saved.config, names, fmt) : help}
                </p>
              </div>
              {editing !== kind && (
                <AppButton
                  size="sm"
                  variant="tertiary"
                  onClick={() => setEditing(kind)}
                  aria-label={`${saved ? "Edit" : "Add"} ${label.toLowerCase()}`}
                >
                  {saved ? "Edit" : "Add"}
                </AppButton>
              )}
            </div>
            {editing === kind && (
              <RuleEditor
                kind={kind}
                code={data.product.code}
                saved={saved ?? null}
                catalogue={data.catalogue.filter((p) => p.code !== data.product.code)}
                onDraft={(rule) => setDrafts((d) => ({ ...d, [kind]: rule ?? undefined }))}
                onClose={(changed) => {
                  setEditing(null);
                  setDrafts({});
                  if (changed) onChanged();
                }}
              />
            )}
          </div>
        );
      })}
      <WorkedExample
        product={{ ...data.product, rules }}
        bundleCodes={rules.flatMap((r) => (r.kind === "BUNDLE" ? r.withCodes : []))}
      />
    </section>
  );
}

function SetupFee({ code, fee, onSaved }: { code: string; fee: number; onSaved: () => void }) {
  const fmt = useFormat();
  const [value, setValue] = useState(kw(fmt, fee));
  const [error, setError] = useState<string | undefined>();
  const [busy, start] = useTransition();
  return (
    <form
      aria-label="Setup fee"
      noValidate
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const res = await setSetupFeeAction(code, { setupFee: value });
          if (!res.ok) {
            setError(res.error.fields?.setupFee ?? res.error.message);
            return;
          }
          setError(undefined);
          notify.success("Setup fee saved");
          onSaved();
        });
      }}
    >
      <PillField
        className="flex-1"
        label={`Setup fee (${fmt.symbol}), once per line`}
        inputMode="decimal"
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setError(undefined);
        }}
        error={error}
      />
      <AppButton type="submit" size="sm" variant="secondary" loading={busy} className="mb-1">
        Save fee
      </AppButton>
    </form>
  );
}

type Row = Record<string, string>;

function rowsOf(kind: RuleKind, saved: RuleConfig | null, fmt: Formatter): Row[] {
  if (saved?.kind === "TIER") {
    return saved.tiers.map((t) => ({ minQty: String(t.minQty), unitPrice: kw(fmt, t.unitPrice) }));
  }
  if (saved?.kind === "TERM") {
    return saved.steps.map((s) => ({ minMonths: String(s.minMonths), bps: pc(s.bps) }));
  }
  if (kind === "TIER") return [{ minQty: "1", unitPrice: "" }];
  if (kind === "TERM") return [{ minMonths: "24", bps: "" }];
  return [];
}

/** What the form would save, if it reads as numbers; for the live example only. */
function draftOf(
  kind: RuleKind,
  rows: Row[],
  single: Row,
  codes: string[],
  currency: string,
): RuleConfig | null {
  const n = (v: string | undefined) => (v === undefined || v.trim() === "" ? NaN : Number(v));
  if (kind === "TIER") {
    const tiers = rows.map((r) => ({
      minQty: n(r.minQty),
      unitPrice: toMinorUnits(n(r.unitPrice), currency),
    }));
    return tiers.every((t) => Number.isFinite(t.minQty) && Number.isFinite(t.unitPrice))
      ? { kind, tiers }
      : null;
  }
  if (kind === "TERM") {
    const steps = rows.map((r) => ({ minMonths: n(r.minMonths), bps: Math.round(n(r.bps) * 100) }));
    return steps.every((s) => Number.isFinite(s.minMonths) && Number.isFinite(s.bps))
      ? { kind, steps }
      : null;
  }
  const bps = Math.round(n(single.bps) * 100);
  if (!Number.isFinite(bps)) return null;
  if (kind === "VOLUME") {
    const minTotal = toMinorUnits(n(single.minTotal), currency);
    return Number.isFinite(minTotal) ? { kind, minTotal, bps } : null;
  }
  return codes.length ? { kind: "BUNDLE", withCodes: codes, bps } : null;
}

function RuleEditor({
  kind,
  code,
  saved,
  catalogue,
  onDraft,
  onClose,
}: {
  kind: RuleKind;
  code: string;
  saved: ProductPricing["rules"][number] | null;
  catalogue: { code: string; name: string }[];
  onDraft: (rule: RuleConfig | null) => void;
  onClose: (changed: boolean) => void;
}) {
  const fmt = useFormat();
  const [rows, setRows] = useState<Row[]>(() => rowsOf(kind, saved?.config ?? null, fmt));
  const [single, setSingle] = useState<Row>((): Row => {
    const c = saved?.config;
    if (c?.kind === "VOLUME") return { minTotal: kw(fmt, c.minTotal), bps: pc(c.bps) };
    if (c?.kind === "BUNDLE") return { minTotal: "", bps: pc(c.bps) };
    return { minTotal: "", bps: "" };
  });
  const [codes, setCodes] = useState<string[]>(
    saved?.config.kind === "BUNDLE" ? saved.config.withCodes : [],
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();
  const [removing, startRemove] = useTransition();

  const draft = useMemo(
    () => draftOf(kind, rows, single, codes, fmt.currency),
    [kind, rows, single, codes, fmt.currency],
  );
  useEffect(() => onDraft(draft), [draft]); // eslint-disable-line react-hooks/exhaustive-deps

  const isRows = kind === "TIER" || kind === "TERM";
  const first = kind === "TIER" ? "minQty" : "minMonths";
  const second = kind === "TIER" ? "unitPrice" : "bps";
  const err = (k: string) => errors[k];

  function save(e: React.FormEvent) {
    e.preventDefault();
    const input =
      kind === "TIER"
        ? { kind, tiers: rows }
        : kind === "TERM"
          ? { kind, steps: rows }
          : kind === "VOLUME"
            ? { kind, minTotal: single.minTotal, bps: single.bps }
            : { kind, withCodes: codes, bps: single.bps };
    start(async () => {
      const res = await savePriceRuleAction(code, input);
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        notify.error(res.error.fields ? "Fix the highlighted fields" : res.error.message);
        return;
      }
      notify.success("Pricing rule saved");
      onClose(true);
    });
  }

  function remove() {
    if (!saved) return;
    startRemove(async () => {
      const res = await deletePriceRuleAction(saved.id);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      notify.success("Pricing rule removed");
      onClose(true);
    });
  }

  const listKey = kind === "TIER" ? "tiers" : "steps";
  return (
    <form onSubmit={save} noValidate aria-label="Pricing rule" className="mt-2 flex flex-col gap-1">
      {isRows && (
        <>
          {rows.map((row, i) => (
            <div key={i} className="flex items-start gap-2">
              <PillField
                className="flex-1"
                label={
                  kind === "TIER" ? `From units (tier ${i + 1})` : `From months (step ${i + 1})`
                }
                inputMode="numeric"
                value={row[first] ?? ""}
                onChange={(e) =>
                  setRows((r) => r.map((x, j) => (j === i ? { ...x, [first]: e.target.value } : x)))
                }
                error={err(`${listKey}.${i}.${first}`)}
              />
              <PillField
                className="flex-1"
                label={
                  kind === "TIER"
                    ? `Unit price, ${fmt.symbol} (tier ${i + 1})`
                    : `% off (step ${i + 1})`
                }
                inputMode="decimal"
                value={row[second] ?? ""}
                onChange={(e) =>
                  setRows((r) =>
                    r.map((x, j) => (j === i ? { ...x, [second]: e.target.value } : x)),
                  )
                }
                error={err(`${listKey}.${i}.${second}`)}
              />
              {rows.length > 1 && (
                <button
                  type="button"
                  aria-label={`Remove ${kind === "TIER" ? "tier" : "step"} ${i + 1}`}
                  onClick={() => setRows((r) => r.filter((_, j) => j !== i))}
                  className="hover:bg-soft mt-[26px] grid size-10 shrink-0 place-items-center rounded-full"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              )}
            </div>
          ))}
          {err(listKey) && <p className="text-danger pl-2 text-xs">{err(listKey)}</p>}
          <div>
            <AppButton
              type="button"
              size="sm"
              variant="tertiary"
              icon={Plus}
              onClick={() => setRows((r) => [...r, { [first]: "", [second]: "" }])}
            >
              {kind === "TIER" ? "Add tier" : "Add step"}
            </AppButton>
          </div>
        </>
      )}
      {kind === "VOLUME" && (
        <PillField
          label={`From a line of, ${fmt.symbol}`}
          inputMode="decimal"
          value={single.minTotal ?? ""}
          onChange={(e) => setSingle((s) => ({ ...s, minTotal: e.target.value }))}
          error={err("minTotal")}
        />
      )}
      {kind === "BUNDLE" && (
        <fieldset className="flex flex-col gap-1.5 pt-2">
          <legend className="pb-1 pl-2 text-xs font-semibold">When bought with</legend>
          <div className="flex flex-wrap gap-1.5">
            {catalogue.map((p) => {
              const on = codes.includes(p.code);
              return (
                <button
                  key={p.code}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setCodes((c) => (on ? c.filter((x) => x !== p.code) : [...c, p.code]))
                  }
                  className={cn(
                    "rounded-full border px-3 py-1.5 text-xs font-semibold",
                    on ? "bg-ink text-shell border-ink" : "border-line bg-card hover:border-ink",
                  )}
                >
                  {p.name}
                </button>
              );
            })}
          </div>
          {err("withCodes") && <p className="text-danger pl-2 text-xs">{err("withCodes")}</p>}
        </fieldset>
      )}
      {(kind === "VOLUME" || kind === "BUNDLE") && (
        <PillField
          label="% off"
          inputMode="decimal"
          value={single.bps ?? ""}
          onChange={(e) => setSingle((s) => ({ ...s, bps: e.target.value }))}
          error={err("bps")}
        />
      )}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <AppButton type="submit" size="sm" loading={busy}>
          Save rule
        </AppButton>
        <AppButton type="button" size="sm" variant="secondary" onClick={() => onClose(false)}>
          Cancel
        </AppButton>
        {saved && (
          <AppButton type="button" size="sm" variant="tertiary" loading={removing} onClick={remove}>
            Remove rule
          </AppButton>
        )}
      </div>
    </form>
  );
}

/** Prices one line the way a quote will, with the rules as they stand (drafts included). */
function WorkedExample({
  product,
  bundleCodes,
}: {
  product: Parameters<typeof priceQuoteLine>[0];
  bundleCodes: string[];
}) {
  const fmt = useFormat();
  const [qty, setQty] = useState("1");
  const [months, setMonths] = useState("12");
  const [bundled, setBundled] = useState(false);
  const quantity = Math.max(1, Math.floor(Number(qty) || 1));
  const termMonths = Math.min(120, Math.max(1, Math.floor(Number(months) || 12)));
  const line = priceQuoteLine(
    product,
    { productCode: product.code, quantity, termMonths },
    bundled ? [product.code, ...bundleCodes] : [product.code],
  );
  return (
    <div
      aria-label="Worked example"
      role="group"
      className="bg-soft flex flex-col gap-2 rounded-[18px] p-3"
    >
      <h4 className="text-sm font-semibold">Worked example</h4>
      <div className="flex gap-2">
        <PillField
          className="flex-1"
          label="Units"
          inputMode="numeric"
          value={qty}
          onChange={(e) => setQty(e.target.value)}
        />
        <PillField
          className="flex-1"
          label="Months"
          inputMode="numeric"
          value={months}
          onChange={(e) => setMonths(e.target.value)}
        />
      </div>
      {bundleCodes.length > 0 && (
        <label className="flex items-center gap-2 pl-2 text-sm">
          <input type="checkbox" checked={bundled} onChange={(e) => setBundled(e.target.checked)} />
          The bundled products are on the quote
        </label>
      )}
      <dl data-example className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm tabular-nums">
        <dt>List price for the term</dt>
        <dd className="text-right">{fmt.money(line.listTotal)}</dd>
        {line.applied.map((r) => (
          <div key={r.kind} className="contents">
            <dt className="text-mute">{r.label}</dt>
            <dd className="text-right">-{fmt.money(r.amount)}</dd>
          </div>
        ))}
        {line.setupFee > 0 && (
          <>
            <dt className="text-mute">Setup fee</dt>
            <dd className="text-right">{fmt.money(line.setupFee)}</dd>
          </>
        )}
        <dt className="font-semibold">Line total</dt>
        <dd data-example-total className="text-right font-semibold">
          {fmt.money(line.total)}
        </dd>
      </dl>
    </div>
  );
}
