"use client";

import { useState, useTransition } from "react";
import { ArrowLeft, ArrowRight, Check, Info, Plus, Sparkles, Trash2 } from "lucide-react";

import { newRowId, SectorEditor, type SectorDraft } from "@/components/sectors/sector-editor";
import { AppButton } from "@/components/shared/app-button";
import { LeadProfileEditor, type ProfileErrors } from "@/components/shared/lead-profile-editor";
import { LocaleSelect } from "@/components/shared/locale-select";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { LoaderPill } from "@/components/shared/page-states";
import { Pill } from "@/components/shared/pills";
import {
  type EditorStage,
  errorsAfterChange,
  StageEditor,
  type StageErrors,
  toEditorStages,
} from "@/components/shared/stage-editor";
import {
  currencyName,
  currencySymbol,
  fromMinorUnits,
  parseMajorAmount,
  toMinorUnits,
} from "@/lib/money";
import { cn } from "@/lib/utils";
import {
  completeOnboardingAction,
  draftSetupAction,
  skipOnboardingAction,
} from "@/modules/onboarding/actions";
import {
  formToInput,
  profileFieldErrors,
  profileToForm,
  templateLeadProfile,
  type LeadProfileForm,
} from "@/modules/lead-profile/service";
import { templateSetup } from "@/modules/onboarding/service";
import { PACKS } from "@/modules/industry/packs";
import {
  overridesFromVocabulary,
  packFor,
  resolveVocabulary,
  word,
} from "@/modules/industry/service";
import {
  FEATURE_KEYS,
  FEATURES,
  NOUN_KEYS,
  type FeatureKey,
  type NounKey,
  type Vocabulary,
} from "@/modules/industry/types";
import type { RuleInput } from "@/modules/intelligence/rules/types";
import { MAX_SETUP_PRODUCTS, type Setup } from "@/modules/onboarding/types";
import { stageFieldErrors } from "@/modules/pipeline/service";
import type { OrganisationSettings } from "@/modules/organisations/types";
import type { StageField } from "@/modules/pipeline/types";

type Step = "business" | "words" | "pipeline" | "sectors" | "products" | "rules" | "profile";

/** E20-15: the step names in the organisation's words as drafted (B2B: as they always were). */
function stepsFor(v: Vocabulary, b2b: boolean): { key: Step; label: string }[] {
  return [
    { key: "business", label: b2b ? "Your business" : "About you" },
    { key: "words", label: "How we talk" },
    { key: "pipeline", label: word(v, "pipeline") },
    { key: "sectors", label: word(v, "sector", { plural: true }) },
    { key: "products", label: word(v, "product", { plural: true }) },
    { key: "rules", label: "Recommendations" },
    { key: "profile", label: b2b ? "Who you sell to" : "Who you serve" },
  ];
}

/** What each record word means, for the How we talk step. */
const NOUN_MEANING: Record<NounKey, string> = {
  account: "The organisations or households you work with",
  contact: "The people at each of them",
  lead: "Someone new who got in touch",
  deal: "What you work towards with someone",
  pipeline: "The journey those go through",
  product: "What you offer",
  contract: "Signed agreements",
  engagement: "Visits, events and meetings you log",
  sector: "The groups you sort them into",
};

const PROFILE_PREFIX = "leadProfile.profile.";
/** The form without its products, to tell whether the admin changed the drafted profile. */
const profileKey = (f: LeadProfileForm) => JSON.stringify({ ...f, products: [] });

/** A drafted recommendation rule (E12-20) and whether the admin keeps it. */
type RuleDraft = { rule: RuleInput; keep: boolean };

/** A product row as typed: the price is text in the main unit until it is saved as minor units. */
type ProductRow = { code: string; name: string; category: string; price: string };

const toRows = (setup: Setup, currency: string): ProductRow[] =>
  setup.products.map((p) => ({
    code: p.code,
    name: p.name,
    category: p.category,
    price: String(fromMinorUnits(p.listPrice, currency)),
  }));

/** Sector names as editor rows; onboarding only adds, renames, reorders and removes. */
const toSectorRows = (names: readonly string[] = []): SectorDraft[] =>
  names.map((name) => ({
    id: newRowId(),
    key: null,
    name,
    archived: false,
    accounts: 0,
    leads: 0,
  }));

const fieldClass =
  "bg-soft focus:bg-card focus:border-ink h-11 w-full min-w-0 rounded-full border-[1.5px] border-transparent px-4 text-[15px] outline-none transition-colors";

export function OnboardingWizard({
  company,
  firstName,
  locale,
}: {
  company: string;
  firstName: string;
  /** E12-16: the currency and time zone now, and the choices. */
  locale: Pick<OrganisationSettings, "currency" | "timeZone" | "currencies" | "timeZones">;
}) {
  const [step, setStep] = useState<Step>("business");
  const [industry, setIndustry] = useState("");
  // E20-08: the kind of organisation, suggested from the description until the admin picks one.
  // "" lets Brutus pick from the description.
  const [pack, setPack] = useState("");
  // E20-13: how the app will talk, as Brutus drafted it; the admin changes it on its own step.
  const [profilePack, setProfilePack] = useState("b2b");
  const [words, setWords] = useState<Vocabulary>(() => resolveVocabulary("b2b"));
  const [disabled, setDisabled] = useState<FeatureKey[]>([]);
  const [currency, setCurrency] = useState(locale.currency);
  const [timeZone, setTimeZone] = useState(locale.timeZone);
  const [stages, setStages] = useState(() => toEditorStages(templateSetup().stages));
  const [sectors, setSectors] = useState(() => toSectorRows(templateSetup().sectors));
  const [products, setProducts] = useState<ProductRow[]>([]);
  const [rules, setRules] = useState<RuleDraft[]>([]);
  const [source, setSource] = useState<"ai" | "template" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stageErrors, setStageErrors] = useState<StageErrors>({});
  const [profile, setProfile] = useState<LeadProfileForm>(() =>
    profileToForm(templateLeadProfile([])),
  );
  const [draftedProfile, setDraftedProfile] = useState(() => profileKey(profile));
  const [profileSource, setProfileSource] = useState<"ai" | "template">("template");
  const [productsTouched, setProductsTouched] = useState(false);
  const [profileErrors, setProfileErrors] = useState<ProfileErrors>({});
  const [wordErrors, setWordErrors] = useState<Record<string, string>>({});
  const [drafting, startDraft] = useTransition();
  const [saving, startSave] = useTransition();
  const busy = drafting || saving;

  const draft = () =>
    startDraft(async () => {
      setError(null);
      const res = await draftSetupAction({ industry, currency, timeZone, pack });
      if (!res.ok) {
        const f = res.error.fields;
        setError(f?.industry ?? f?.currency ?? f?.timeZone ?? res.error.message);
        return;
      }
      const drafted_ = res.data.setup.profile;
      const base = drafted_?.pack ?? res.data.pack;
      setProfilePack(base);
      setWords(resolveVocabulary(base, drafted_?.vocabulary));
      setDisabled([...(drafted_?.disabledFeatures ?? packFor(base).disabledFeatures)]);
      setStages(toEditorStages(res.data.setup.stages));
      setStageErrors({});
      setSectors(toSectorRows(res.data.setup.sectors));
      setProducts(toRows(res.data.setup, currency));
      setRules((res.data.setup.rules ?? []).map((rule) => ({ rule, keep: true })));
      setSource(res.data.source);
      const drafted = profileToForm(res.data.leadProfile.profile);
      setProfile(drafted);
      setDraftedProfile(profileKey(drafted));
      setProfileSource(res.data.leadProfile.source);
      setProductsTouched(false);
      setStep("words");
    });

  /** The products typed on step 3, as the profile can name them. */
  const productChoices = products
    .filter((p) => p.code.trim())
    .map((p) => ({ code: p.code.trim().toUpperCase(), name: p.name.trim() || p.code }));

  const toProfile = () => {
    // Sectors renamed or removed on the sectors step can no longer be picked.
    const names = new Set(sectors.map((row) => row.name.trim()).filter(Boolean));
    setProfile((f) => ({
      ...f,
      sectors: f.sectors.filter((n) => names.has(n)),
      excludedSectors: f.excludedSectors.filter((n) => names.has(n)),
    }));
    // Until the admin picks, the profile names every product they set up.
    if (!productsTouched) {
      setProfile((f) => ({ ...f, products: productChoices.map((p) => p.code) }));
    }
    setStep("profile");
  };

  // A rule can only be kept while every product it names is still on the list.
  const codes = new Set(products.map((p) => p.code.trim().toUpperCase()).filter(Boolean));
  const categories = new Set(products.map((p) => p.category.trim()).filter(Boolean));
  const usable = (rule: RuleInput) =>
    codes.has(rule.recommend) &&
    rule.has.every((c) => codes.has(c)) &&
    (!rule.hasCategory || categories.has(rule.hasCategory));
  const productName = (code: string) =>
    products.find((p) => p.code.trim().toUpperCase() === code)?.name.trim() || code;

  const finish = () =>
    startSave(async () => {
      setError(null);
      const unchanged = profileKey(profile) === draftedProfile;
      const res = await completeOnboardingAction({
        profile: {
          pack: profilePack,
          vocabulary: overridesFromVocabulary(profilePack, words),
          disabledFeatures: FEATURE_KEYS.filter((f) => disabled.includes(f)),
        },
        leadProfile: {
          profile: formToInput(profile),
          origin: !unchanged ? "MANUAL" : profileSource === "ai" ? "BRUTUS" : "TEMPLATE",
        },
        rules: rules.filter((r) => r.keep && usable(r.rule)).map((r) => r.rule),
        stages: stages.map(({ stage, name, probability }) => ({ stage, name, probability })),
        sectors: sectors.map((s) => s.name.trim()).filter(Boolean),
        products: products
          .filter((p) => p.code.trim() || p.name.trim())
          .map((p) => ({
            code: p.code,
            name: p.name,
            category: p.category,
            listPrice: p.price.trim() ? toMinorUnits(parseMajorAmount(p.price), currency) : 0,
          })),
      });
      // A successful save redirects, so a result here is always a refusal.
      if (!res || res.ok) return;
      // A stage rule is shown next to its field, back on the stages step.
      const refused = stageFieldErrors(res.error.fields).fields;
      // A rule about the list as a whole ("Keep at least 2 open stages.") is named "stages".
      const listRule = res.error.fields?.stages;
      setStageErrors(refused);
      const sectorError = Object.entries(res.error.fields ?? {}).find(([k]) =>
        k.startsWith("sectors"),
      )?.[1];
      const refusedProfile = profileFieldErrors(res.error.fields, PROFILE_PREFIX);
      setProfileErrors(refusedProfile);
      const wordError = Object.entries(res.error.fields ?? {}).find(([k]) =>
        k.startsWith("profile."),
      );
      if (wordError) {
        setWordErrors(
          Object.fromEntries(
            Object.entries(res.error.fields ?? {}).filter(([k]) => k.startsWith("profile.")),
          ),
        );
        setStep("words");
        setError("Fix the highlighted words, then finish again.");
      } else if (Object.keys(refusedProfile).length) {
        setStep("profile");
        setError("Fix the highlighted fields, then finish again.");
      } else if (Object.keys(refused).length || listRule) {
        setStep("pipeline");
        setError(listRule ?? "Fix the highlighted stages, then finish again.");
      } else if (Object.keys(res.error.fields ?? {}).some((k) => k.startsWith("rules"))) {
        setStep("rules");
        setError(res.error.message);
      } else if (sectorError) {
        setStep("sectors");
        setError(sectorError);
      } else {
        setError(res.error.message);
      }
    });

  const skip = () =>
    startSave(async () => {
      const res = await skipOnboardingAction();
      if (res && !res.ok) setError(res.error.message);
    });

  const setStage = (next: EditorStage[], touched: { uid: string; fields: StageField[] }[]) => {
    setStageErrors((all) => errorsAfterChange(all, stages, next, touched));
    setStages(next);
  };
  const setProduct = (index: number, change: Partial<ProductRow>) =>
    setProducts((all) => all.map((p, i) => (i === index ? { ...p, ...change } : p)));

  const b2b = profilePack === "b2b";
  const STEPS = stepsFor(words, b2b);
  const current = STEPS.findIndex((s) => s.key === step);
  const setNoun = (k: NounKey, form: "one" | "many", value: string) =>
    setWords((w) => ({ ...w, nouns: { ...w.nouns, [k]: { ...w.nouns[k], [form]: value } } }));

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
              Tell us what you do and who you serve. Brutus, our AI assistant, will draft your
              stages, the groups you work with and what you offer. You review and change everything
              before it is saved.
            </p>
          </div>
          <label className="flex flex-col gap-2 text-sm font-semibold">
            What does {company} do, and who does it serve?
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
          <label className="flex flex-col gap-2 text-sm font-semibold">
            Kind of organisation
            <select
              name="pack"
              value={pack}
              disabled={busy}
              onChange={(e) => setPack(e.target.value)}
              className="bg-soft focus:bg-card focus:border-ink h-[50px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] font-normal outline-none"
            >
              <option value="">Let Brutus decide from my description</option>
              {PACKS.map((p) => (
                <option key={p.key} value={p.key}>
                  {p.name}
                </option>
              ))}
            </select>
            <span className="text-mute text-[13px] font-normal">
              {pack
                ? `${packFor(pack).description} Brutus starts from these words.`
                : "Any organisation works: a business, church, school, club, clinic, charity or anything else."}{" "}
              You check every word on the next step, and can change them later in Settings.
            </span>
          </label>
          <div className="grid gap-4 md:grid-cols-2">
            <LocaleSelect
              label="Currency"
              name="currency"
              value={currency}
              options={locale.currencies}
              onChange={setCurrency}
              disabled={busy}
            />
            <LocaleSelect
              label="Time zone"
              name="timeZone"
              value={timeZone}
              options={locale.timeZones}
              onChange={setTimeZone}
              disabled={busy}
            />
          </div>
          <p className="text-mute -mt-2 text-[13px]">
            Money is shown in this currency and dates in this time zone. You can change them later
            in Settings, Organisation.
          </p>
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

      {step === "words" && (
        <section className="mt-6 flex flex-col gap-4" data-testid="words-step">
          <div>
            <h1 className="text-[26px] leading-tight font-bold tracking-tight">
              How we talk to you
            </h1>
            <p className="text-mute mt-2 text-[15px]">
              The menu, lists, forms and Brutus will use these words. Change any of them, and switch
              off what you will not use. Stored records never change, so you can adjust this later
              in Settings.
            </p>
            <SourceNote source={source} />
          </div>
          <label className="flex max-w-[420px] flex-col gap-2 text-sm font-semibold">
            What you are, in a few words
            <input
              name="kind"
              value={words.kind}
              maxLength={40}
              onChange={(e) => setWords((w) => ({ ...w, kind: e.target.value }))}
              aria-invalid={wordErrors["profile.vocabulary.kind"] ? true : undefined}
              className={cn(fieldClass, "font-normal")}
            />
            {wordErrors["profile.vocabulary.kind"] && (
              <span className="text-danger text-xs font-normal">
                {wordErrors["profile.vocabulary.kind"]}
              </span>
            )}
          </label>
          <ul className="flex flex-col gap-3">
            {NOUN_KEYS.map((k) => (
              <li key={k} className="bg-soft rounded-2xl p-3">
                <p className="text-mute mb-2 text-xs font-semibold">{NOUN_MEANING[k]}</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {(["one", "many"] as const).map((form) => {
                    const err = wordErrors[`profile.vocabulary.nouns.${k}.${form}`];
                    return (
                      <label key={form} className="flex flex-col gap-1 text-xs font-semibold">
                        {form === "one" ? "One" : "Many"}
                        <input
                          name={`${k}.${form}`}
                          value={words.nouns[k][form]}
                          maxLength={40}
                          onChange={(e) => setNoun(k, form, e.target.value)}
                          aria-invalid={err ? true : undefined}
                          className={cn(fieldClass, "bg-card font-normal")}
                        />
                        {err && <span className="text-danger font-normal">{err}</span>}
                      </label>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold">Features</legend>
            {FEATURE_KEYS.map((f) => (
              <div key={f} className="bg-soft flex items-start gap-3 rounded-2xl px-3.5 py-2.5">
                <KitCheckbox
                  id={`ob-feature-${f}`}
                  checked={!disabled.includes(f)}
                  onChange={() =>
                    setDisabled((d) => (d.includes(f) ? d.filter((x) => x !== f) : [...d, f]))
                  }
                />
                <label htmlFor={`ob-feature-${f}`} className="min-w-0 cursor-pointer">
                  <span className="block text-sm font-semibold">{FEATURES[f].name}</span>
                  <span className="text-mute block text-xs">{FEATURES[f].description}</span>
                </label>
              </div>
            ))}
          </fieldset>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <AppButton variant="ghost" icon={ArrowLeft} onClick={() => setStep("business")}>
              Back
            </AppButton>
            <AppButton icon={ArrowRight} onClick={() => setStep("pipeline")}>
              Next: {word(words, "pipeline", { lower: true })}
            </AppButton>
          </div>
        </section>
      )}

      {step === "pipeline" && (
        <section className="mt-6 flex flex-col gap-4">
          <div>
            <h1 className="text-[26px] leading-tight font-bold tracking-tight">
              {b2b
                ? "Your pipeline stages"
                : `Your ${word(words, "pipeline", { lower: true })} stages`}
            </h1>
            <p className="text-mute mt-2 text-[15px]">
              Name each stage the way your team talks, and set how likely a deal in it is to be won.
              Add the stages your sale needs, remove the ones it does not and put them in order;
              keep at least two.
            </p>
            <SourceNote source={source} />
          </div>
          <StageEditor stages={stages} errors={stageErrors} onChange={setStage} disabled={saving} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <AppButton variant="ghost" icon={ArrowLeft} onClick={() => setStep("words")}>
              Back
            </AppButton>
            <AppButton icon={ArrowRight} onClick={() => setStep("sectors")}>
              Next: {word(words, "sector", { plural: true, lower: true })}
            </AppButton>
          </div>
        </section>
      )}

      {step === "sectors" && (
        <section className="mt-6 flex flex-col gap-4">
          <div>
            <h1 className="text-[26px] leading-tight font-bold tracking-tight">
              {b2b
                ? "The sectors you sell into"
                : `Your ${word(words, "sector", { plural: true, lower: true })}`}
            </h1>
            <p className="text-mute mt-2 text-[15px]">
              Every account and lead gets one, and your sales index ranks them. Rename, reorder, add
              or remove them; you can change them later in Settings.
            </p>
            <SourceNote source={source} />
          </div>
          <SectorEditor
            rows={sectors}
            onChange={(rows) => {
              setSectors(rows);
              setError(null);
            }}
            disabled={saving}
            archivable={false}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <AppButton variant="ghost" icon={ArrowLeft} onClick={() => setStep("pipeline")}>
              Back
            </AppButton>
            <AppButton icon={ArrowRight} onClick={() => setStep("products")}>
              Next: {word(words, "product", { plural: true, lower: true })}
            </AppButton>
          </div>
        </section>
      )}

      {step === "products" && (
        <section className="mt-6 flex flex-col gap-4">
          <div>
            <h1 className="text-[26px] leading-tight font-bold tracking-tight">
              {b2b ? "What you sell" : "What you offer"}
            </h1>
            <p className="text-mute mt-2 text-[15px]">
              A starter list of your products or services with a typical annual price in{" "}
              {currencyName(currency)}. Deals and recommendations use it. You can add the rest
              later.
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
                    aria-label={`Annual price in ${currencyName(currency)}`}
                    placeholder={`${currencySymbol(currency)} per year`}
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
            <AppButton variant="ghost" icon={ArrowLeft} onClick={() => setStep("sectors")}>
              Back
            </AppButton>
            <AppButton icon={ArrowRight} onClick={() => setStep("rules")}>
              Next: recommendations
            </AppButton>
          </div>
        </section>
      )}

      {step === "rules" && (
        <section className="mt-6 flex flex-col gap-4">
          <div>
            <h1 className="text-[26px] leading-tight font-bold tracking-tight">
              Cross-sell recommendations
            </h1>
            <p className="text-mute mt-2 text-[15px]">
              Rules that suggest what an account should buy next, from what it already has. Keep the
              ones that fit your business; you can edit them or add more in Settings,
              Recommendations.
            </p>
            <SourceNote source={source} />
          </div>
          {rules.length === 0 ? (
            <p
              className="bg-main text-mute rounded-[22px] px-4 py-6 text-center text-[15px]"
              data-testid="rules-empty"
            >
              No rules yet, so accounts get no recommendations until you add some in Settings,
              Recommendations. That is fine: finish now and add them once you know your customers.
            </p>
          ) : (
            <ul className="flex flex-col gap-2.5">
              {rules.map((r, i) => {
                const ok = usable(r.rule);
                const id = `draft-rule-${i}`;
                return (
                  <li
                    key={i}
                    data-testid="draft-rule"
                    className={cn(
                      "bg-main flex items-start gap-3 rounded-[22px] p-4",
                      !ok && "opacity-60",
                    )}
                  >
                    <span className="pt-0.5">
                      <KitCheckbox
                        id={id}
                        checked={ok && r.keep}
                        onChange={() =>
                          ok &&
                          setRules((all) =>
                            all.map((x, j) => (j === i ? { ...x, keep: !x.keep } : x)),
                          )
                        }
                      />
                    </span>
                    <label htmlFor={id} className="min-w-0 flex-1 text-sm">
                      <span className="block font-semibold">
                        Recommend {productName(r.rule.recommend)} (
                        {Math.round(r.rule.probability * 100)}%)
                      </span>
                      <span className="text-mute block">
                        {[
                          ...(r.rule.has.length
                            ? [`To accounts with ${r.rule.has.map(productName).join(" and ")}`]
                            : []),
                          ...(r.rule.hasCategory
                            ? [`To accounts with any ${r.rule.hasCategory} product`]
                            : []),
                          ...(r.rule.minSites ? [`${r.rule.minSites}+ sites`] : []),
                        ].join(", ")}
                        . {r.rule.reason}
                      </span>
                      {!ok && (
                        <span className="text-danger mt-1 block text-[13px] font-medium">
                          It names a product you removed, so it will not be saved.
                        </span>
                      )}
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <AppButton variant="ghost" icon={ArrowLeft} onClick={() => setStep("products")}>
              Back
            </AppButton>
            <AppButton icon={ArrowRight} onClick={toProfile}>
              Next: {b2b ? "who you sell to" : "who you serve"}
            </AppButton>
          </div>
        </section>
      )}

      {step === "profile" && (
        <section className="mt-6 flex flex-col gap-4">
          <div>
            <h1 className="text-[26px] leading-tight font-bold tracking-tight">
              {b2b ? "Who you sell to" : "Who you serve"}
            </h1>
            <p className="text-mute mt-2 text-[15px]">
              Your lead profile: the sectors, places and search phrases the lead engine looks for
              new customers with. Add at least one sector or search phrase so it can start. You can
              change it any time in Settings.
            </p>
            <p
              className="text-mute mt-3 flex items-center gap-1.5 text-[13px]"
              data-testid="profile-source"
            >
              {profileSource === "ai" ? (
                <>
                  <Sparkles aria-hidden className="size-3.5" /> Drafted by Brutus from your
                  description. Check it before you finish.
                </>
              ) : (
                <>
                  <Info aria-hidden className="size-3.5" /> A plain starting template. Fill in who
                  you sell to.
                </>
              )}
            </p>
          </div>
          <LeadProfileEditor
            form={profile}
            errors={profileErrors}
            catalogue={productChoices}
            sectorOptions={sectors
              .map((row) => row.name.trim())
              .filter(Boolean)
              .map((name) => ({ value: name, label: name }))}
            disabled={saving}
            onChange={(patch, field) => {
              if ("products" in patch) setProductsTouched(true);
              setProfile((f) => ({ ...f, ...patch }));
              setProfileErrors((all) =>
                Object.fromEntries(Object.entries(all).filter(([k]) => k !== field)),
              );
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <AppButton variant="ghost" icon={ArrowLeft} onClick={() => setStep("rules")}>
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
