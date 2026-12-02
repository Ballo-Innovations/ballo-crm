"use client";

import { useState, useTransition } from "react";
import { ArrowLeft, ArrowRight, Check, Info, Plus, Sparkles, Trash2 } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";
import { LoaderPill } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  completeOnboardingAction,
  draftSetupAction,
  skipOnboardingAction,
} from "@/modules/onboarding/actions";
import { templateSetup } from "@/modules/onboarding/service";
import { MAX_SETUP_PRODUCTS, type Setup } from "@/modules/onboarding/types";
import { OPEN_STAGES } from "@/modules/pipeline/types";

type Step = "business" | "pipeline" | "products";
const STEPS: { key: Step; label: string }[] = [
  { key: "business", label: "Your business" },
  { key: "pipeline", label: "Pipeline" },
  { key: "products", label: "Products" },
];

/** A product row as typed: the price is kwacha text until it is saved as ngwee. */
type ProductRow = { code: string; name: string; category: string; price: string };

const toRows = (setup: Setup): ProductRow[] =>
  setup.products.map((p) => ({
    code: p.code,
    name: p.name,
    category: p.category,
    price: String(p.listPrice / 100),
  }));

const fieldClass =
  "bg-soft focus:bg-card focus:border-ink h-11 w-full min-w-0 rounded-full border-[1.5px] border-transparent px-4 text-[15px] outline-none transition-colors";

export function OnboardingWizard({ company, firstName }: { company: string; firstName: string }) {
  const [step, setStep] = useState<Step>("business");
  const [industry, setIndustry] = useState("");
  const [stages, setStages] = useState(templateSetup().stages);
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [source, setSource] = useState<"ai" | "template" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drafting, startDraft] = useTransition();
  const [saving, startSave] = useTransition();
  const busy = drafting || saving;

  const draft = () =>
    startDraft(async () => {
      setError(null);
      const res = await draftSetupAction({ industry });
      if (!res.ok) {
        setError(res.error.fields?.industry ?? res.error.message);
        return;
      }
      setStages(res.data.setup.stages);
      setProducts(toRows(res.data.setup));
      setSource(res.data.source);
      setStep("pipeline");
    });

  const finish = () =>
    startSave(async () => {
      setError(null);
      const res = await completeOnboardingAction({
        stages,
        products: products
          .filter((p) => p.code.trim() || p.name.trim())
          .map((p) => ({
            code: p.code,
            name: p.name,
            category: p.category,
            listPrice: Math.round(Number(p.price.replace(/[, ]/g, "")) * 100),
          })),
      });
      // A successful save redirects, so a result here is always a refusal.
      if (res && !res.ok) setError(res.error.message);
    });

  const skip = () =>
    startSave(async () => {
      const res = await skipOnboardingAction();
      if (res && !res.ok) setError(res.error.message);
    });

  const setStage = (key: string, change: Partial<(typeof stages)[number]>) =>
    setStages((all) => all.map((s) => (s.stage === key ? { ...s, ...change } : s)));
  const setProduct = (index: number, change: Partial<ProductRow>) =>
    setProducts((all) => all.map((p, i) => (i === index ? { ...p, ...change } : p)));

  const current = STEPS.findIndex((s) => s.key === step);

  return (
    <div className="bg-card rounded-card p-5 md:p-9">
      <ol className="flex flex-wrap items-center gap-2" aria-label="Setup steps">
        {STEPS.map((s, i) => (
          <li key={s.key} aria-current={i === current ? "step" : undefined}>
            <Pill strong={i === current} className={cn(i > current && "text-mute")}>
              {i < current && <Check aria-hidden className="-mt-0.5 mr-1 inline size-3" />}
              {i + 1}. {s.label}
            </Pill>
          </li>
        ))}
      </ol>

      {error && (
        <p
          role="alert"
          className="bg-danger/10 text-danger mt-5 flex items-start gap-2 rounded-2xl px-4 py-3 text-sm font-medium"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          {error}
        </p>
      )}

      {step === "business" && (
        <section className="mt-6 flex flex-col gap-4">
          <div>
            <h1 className="text-[26px] leading-tight font-bold tracking-tight">
              Welcome{firstName ? `, ${firstName}` : ""}. Let&apos;s set up {company}.
            </h1>
            <p className="text-mute mt-2 text-[15px]">
              Tell us what you sell and who you sell it to. Brutus, our AI assistant, will draft
              your pipeline stages and a starter product list. You review and change everything
              before it is saved.
            </p>
          </div>
          <label className="flex flex-col gap-2 text-sm font-semibold">
            What does {company} sell, and to whom?
            <textarea
              name="industry"
              rows={4}
              maxLength={600}
              value={industry}
              onChange={(e) => setIndustry(e.target.value)}
              placeholder="For example: We supply packaged foods to supermarkets and hotels across Zambia, on annual supply contracts."
              className="bg-soft focus:bg-card focus:border-ink placeholder:text-mute min-h-[120px] rounded-[22px] border-[1.5px] border-transparent px-4 py-3 text-[15px] font-normal transition-colors outline-none"
            />
          </label>
          {drafting && <LoaderPill label="Brutus is drafting your setup…" />}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <AppButton variant="ghost" onClick={skip} disabled={busy}>
              Skip for now
            </AppButton>
            <AppButton variant="hero" icon={Sparkles} onClick={draft} loading={drafting}>
              Draft my setup
            </AppButton>
          </div>
        </section>
      )}

      {step === "pipeline" && (
        <section className="mt-6 flex flex-col gap-4">
          <div>
            <h1 className="text-[26px] leading-tight font-bold tracking-tight">
              Your pipeline stages
            </h1>
            <p className="text-mute mt-2 text-[15px]">
              Name each stage the way your team talks, and set how likely a deal in it is to be won.
              Switch off a stage you do not use; keep at least two.
            </p>
            <SourceNote source={source} />
          </div>
          <ul className="flex flex-col gap-2.5">
            {stages.map((s) => {
              const open = (OPEN_STAGES as readonly string[]).includes(s.stage);
              return (
                <li
                  key={s.stage}
                  data-testid={`stage-${s.stage}`}
                  className={cn(
                    "bg-main grid grid-cols-[1fr_auto] items-center gap-3 rounded-[22px] p-3 md:grid-cols-[1fr_130px_auto]",
                    !s.enabled && "opacity-55",
                  )}
                >
                  <input
                    aria-label={`Name of the ${s.stage.toLowerCase().replace("_", " ")} stage`}
                    value={s.name}
                    maxLength={40}
                    onChange={(e) => setStage(s.stage, { name: e.target.value })}
                    className={cn(fieldClass, "col-span-2 md:col-span-1")}
                  />
                  {open ? (
                    <label className="text-mute flex items-center gap-2 text-sm">
                      <input
                        aria-label={`Win probability of ${s.name}, percent`}
                        type="number"
                        min={1}
                        max={99}
                        disabled={!s.enabled}
                        value={Math.round(s.probability * 100)}
                        onChange={(e) =>
                          setStage(s.stage, { probability: Number(e.target.value) / 100 })
                        }
                        className={cn(fieldClass, "w-[84px] text-right tabular-nums")}
                      />
                      % win
                    </label>
                  ) : (
                    <span className="text-mute text-sm">
                      {s.stage === "CLOSED_WON" ? "100% (won)" : "0% (lost)"}
                    </span>
                  )}
                  {open ? (
                    <Switch
                      aria-label={`Use the ${s.name} stage`}
                      checked={s.enabled}
                      onCheckedChange={(enabled) => setStage(s.stage, { enabled })}
                    />
                  ) : (
                    <span className="hidden md:block" />
                  )}
                </li>
              );
            })}
          </ul>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <AppButton variant="ghost" icon={ArrowLeft} onClick={() => setStep("business")}>
              Back
            </AppButton>
            <AppButton icon={ArrowRight} onClick={() => setStep("products")}>
              Next: products
            </AppButton>
          </div>
        </section>
      )}

      {step === "products" && (
        <section className="mt-6 flex flex-col gap-4">
          <div>
            <h1 className="text-[26px] leading-tight font-bold tracking-tight">What you sell</h1>
            <p className="text-mute mt-2 text-[15px]">
              A starter list of your products or services with a typical annual price in kwacha.
              Deals and recommendations use it. You can add the rest later.
            </p>
            <SourceNote source={source} />
          </div>
          {products.length === 0 ? (
            <p className="bg-main text-mute rounded-[22px] px-4 py-6 text-center text-[15px]">
              No products yet. Add your first one, or finish and add them later.
            </p>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {products.map((p, i) => (
                <li
                  key={i}
                  data-testid="product-row"
                  className="bg-main grid grid-cols-2 items-center gap-2 rounded-[22px] p-3 md:grid-cols-[110px_1fr_150px_130px_auto]"
                >
                  <input
                    aria-label="Product code"
                    placeholder="Code"
                    value={p.code}
                    maxLength={12}
                    onChange={(e) => setProduct(i, { code: e.target.value.toUpperCase() })}
                    className={fieldClass}
                  />
                  <input
                    aria-label="Product name"
                    placeholder="Name"
                    value={p.name}
                    maxLength={80}
                    onChange={(e) => setProduct(i, { name: e.target.value })}
                    className={fieldClass}
                  />
                  <input
                    aria-label="Category"
                    placeholder="Category"
                    value={p.category}
                    maxLength={40}
                    onChange={(e) => setProduct(i, { category: e.target.value })}
                    className={fieldClass}
                  />
                  <input
                    aria-label="Annual price in kwacha"
                    placeholder="K per year"
                    inputMode="decimal"
                    value={p.price}
                    onChange={(e) => setProduct(i, { price: e.target.value })}
                    className={cn(fieldClass, "text-right tabular-nums")}
                  />
                  <button
                    type="button"
                    aria-label={`Remove ${p.name || "this product"}`}
                    onClick={() => setProducts((all) => all.filter((_, j) => j !== i))}
                    className="hover:bg-soft col-span-2 grid size-10 place-items-center justify-self-end rounded-full transition-colors md:col-span-1"
                  >
                    <Trash2 className="size-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
          <AppButton
            variant="tertiary"
            icon={Plus}
            className="self-start"
            disabled={products.length >= MAX_SETUP_PRODUCTS}
            onClick={() =>
              setProducts((all) => [...all, { code: "", name: "", category: "", price: "" }])
            }
          >
            Add a product
          </AppButton>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <AppButton variant="ghost" icon={ArrowLeft} onClick={() => setStep("pipeline")}>
              Back
            </AppButton>
            <AppButton variant="hero" icon={Check} onClick={finish} loading={saving}>
              Finish setup
            </AppButton>
          </div>
        </section>
      )}
    </div>
  );
}

function SourceNote({ source }: { source: "ai" | "template" | null }) {
  if (!source) return null;
  return (
    <p className="text-mute mt-3 flex items-center gap-1.5 text-[13px]" data-testid="setup-source">
      {source === "ai" ? (
        <>
          <Sparkles aria-hidden className="size-3.5" /> Drafted by Brutus from your description.
          Check it before you continue.
        </>
      ) : (
        <>
          <Info aria-hidden className="size-3.5" /> Brutus was not available, so this is our
          standard setup. Change anything you like.
        </>
      )}
    </p>
  );
}
