"use client";

import { useId, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { ErrorState, LoaderPill } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { applyIndustryPackAction, saveIndustrySettingsAction } from "@/modules/industry/actions";
import { PACKS } from "@/modules/industry/packs";
import { packFor, resolveVocabulary } from "@/modules/industry/service";
import {
  FEATURE_KEYS,
  FEATURES,
  LABEL_GROUPS,
  NOUN_KEYS,
  type FeatureKey,
  type IndustrySettings,
  type LabelGroup,
  type NounKey,
  type Vocabulary,
  type VocabularyOverrides,
} from "@/modules/industry/types";

/** Shown while the settings load. */
export function IndustryLoading() {
  return (
    <section aria-busy className="bg-card rounded-card p-4 md:p-[26px]">
      <LoaderPill label="Loading the industry settings" />
    </section>
  );
}

const NOUN_HINT: Record<NounKey, string> = {
  account: "The organisations or households you work with",
  contact: "The people at each of them",
  lead: "Someone new who got in touch",
  deal: "One piece of work you move through stages",
  pipeline: "The menu name for the board of stages",
  product: "What you offer",
  contract: "Signed agreements",
  engagement: "Visits, events and meetings you log",
};

const GROUP_NAME: Record<LabelGroup, string> = {
  engagementType: "Engagement types",
  tier: "Tiers",
  lifecycle: "Lifecycle stages",
  committeeRole: "Roles on a deal",
};

/**
 * Settings > Industry & wording (E20-07, ADMIN only): the industry pack, the words the app uses
 * for each record type and fixed list, and the features the organisation does not use.
 */
export function IndustryTab({ settings }: { settings: IndustrySettings | "error" }) {
  const router = useRouter();
  if (settings === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the industry settings" onRetry={() => router.refresh()} />
      </section>
    );
  }
  return (
    <div className="flex flex-col gap-4">
      <IndustryForm key={JSON.stringify(settings)} settings={settings} />
      <ApplyPack current={settings.pack} />
    </div>
  );
}

/** The words that differ from the pack's: what is stored. */
function overridesFrom(pack: string, v: Vocabulary): VocabularyOverrides {
  const base = resolveVocabulary(pack);
  const nouns: NonNullable<VocabularyOverrides["nouns"]> = {};
  for (const k of NOUN_KEYS) {
    const one = v.nouns[k].one.trim();
    const many = v.nouns[k].many.trim();
    const n: { one?: string; many?: string } = {};
    if (one && one !== base.nouns[k].one) n.one = one;
    if (many && many !== base.nouns[k].many) n.many = many;
    if (n.one || n.many) nouns[k] = n;
  }
  const labels: Record<string, Record<string, string>> = {};
  for (const g of LABEL_GROUPS) {
    for (const [value, label] of Object.entries(v.labels[g])) {
      const clean = label.trim();
      if (clean && clean !== (base.labels[g] as Record<string, string>)[value]) {
        (labels[g] ??= {})[value] = clean;
      }
    }
  }
  return {
    ...(Object.keys(nouns).length ? { nouns } : {}),
    ...(Object.keys(labels).length ? { labels: labels as VocabularyOverrides["labels"] } : {}),
  };
}

function IndustryForm({ settings }: { settings: IndustrySettings }) {
  const router = useRouter();
  const packId = useId();
  const [pack, setPack] = useState(settings.pack);
  const [words, setWords] = useState<Vocabulary>(() =>
    resolveVocabulary(settings.pack, settings.overrides),
  );
  const [disabled, setDisabled] = useState<FeatureKey[]>(settings.disabledFeatures);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  const chosen = packFor(pack);

  function pickPack(key: string) {
    // A new pack starts from its own words and features; the admin can then change them.
    setPack(key);
    setWords(resolveVocabulary(key));
    setDisabled([...packFor(key).disabledFeatures]);
    setErrors({});
  }

  function setNoun(k: NounKey, form: "one" | "many", value: string) {
    setWords((w) => ({ ...w, nouns: { ...w.nouns, [k]: { ...w.nouns[k], [form]: value } } }));
  }

  function setLabel(g: LabelGroup, value: string, label: string) {
    setWords((w) => ({ ...w, labels: { ...w.labels, [g]: { ...w.labels[g], [value]: label } } }));
  }

  function toggle(f: FeatureKey) {
    setDisabled((d) => (d.includes(f) ? d.filter((x) => x !== f) : [...d, f]));
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const res = await saveIndustrySettingsAction({
        pack,
        vocabulary: overridesFrom(pack, words),
        disabledFeatures: FEATURE_KEYS.filter((f) => disabled.includes(f)),
      });
      if (res.ok) {
        setErrors({});
        notify.success("Industry and wording saved");
        router.refresh();
        return;
      }
      setErrors(res.error.fields ?? {});
      notify.error(res.error.message);
    });
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-4" noValidate>
      <section
        aria-labelledby="ind-pack-h"
        className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
      >
        <div>
          <h2 id="ind-pack-h" className="text-lg font-semibold">
            Industry
          </h2>
          <p className="text-mute text-sm">
            Pick what kind of organisation this is. The app then uses its words and leaves out what
            it does not need. You can change any word below.
          </p>
        </div>
        <label htmlFor={packId} className="text-[13px] font-semibold">
          Kind of organisation
        </label>
        <select
          id={packId}
          value={pack}
          onChange={(e) => pickPack(e.target.value)}
          className="bg-soft focus:border-ink focus:bg-card h-[50px] max-w-[420px] rounded-full border-[1.5px] border-transparent px-[18px] text-[15px] outline-none"
        >
          {PACKS.map((p) => (
            <option key={p.key} value={p.key}>
              {p.name}
            </option>
          ))}
        </select>
        <p className="text-mute text-sm" data-testid="pack-description">
          {chosen.description}
        </p>
        {errors.pack && <p className="text-danger text-xs">{errors.pack}</p>}
      </section>

      <section
        aria-labelledby="ind-words-h"
        className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
      >
        <div>
          <h2 id="ind-words-h" className="text-lg font-semibold">
            Words
          </h2>
          <p className="text-mute text-sm">
            What the menu, lists, forms and Brutus call each kind of record. Stored data does not
            change.
          </p>
        </div>
        <ul className="flex flex-col gap-1">
          {NOUN_KEYS.map((k) => (
            <li key={k} className="grid gap-x-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <p className="text-mute pt-3 pb-1 text-xs font-semibold sm:col-span-2">
                {NOUN_HINT[k]}
              </p>
              <PillField
                label="One"
                name={`nouns.${k}.one`}
                value={words.nouns[k].one}
                onChange={(e) => setNoun(k, "one", e.target.value)}
                error={errors[`vocabulary.nouns.${k}.one`]}
                maxLength={40}
              />
              <PillField
                label="Many"
                name={`nouns.${k}.many`}
                value={words.nouns[k].many}
                onChange={(e) => setNoun(k, "many", e.target.value)}
                error={errors[`vocabulary.nouns.${k}.many`]}
                maxLength={40}
              />
            </li>
          ))}
        </ul>
        {LABEL_GROUPS.map((g) => (
          <details key={g} className="bg-soft rounded-2xl px-4 py-3">
            <summary className="cursor-pointer text-sm font-semibold">{GROUP_NAME[g]}</summary>
            <div className="grid gap-x-3 sm:grid-cols-2">
              {Object.entries(words.labels[g]).map(([value, label]) => (
                <PillField
                  key={value}
                  label={(resolveVocabulary("b2b").labels[g] as Record<string, string>)[value]}
                  name={`labels.${g}.${value}`}
                  value={label}
                  onChange={(e) => setLabel(g, value, e.target.value)}
                  error={errors[`vocabulary.labels.${g}.${value}`]}
                  maxLength={40}
                />
              ))}
            </div>
          </details>
        ))}
        <div>
          <AppButton
            type="button"
            variant="secondary"
            onClick={() => setWords(resolveVocabulary(pack))}
          >
            Reset to the {chosen.name.toLowerCase()} words
          </AppButton>
        </div>
      </section>

      <section
        aria-labelledby="ind-features-h"
        className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
      >
        <div>
          <h2 id="ind-features-h" className="text-lg font-semibold">
            Features
          </h2>
          <p className="text-mute text-sm">
            Switch off what you do not use. It leaves the menu and its pages; nothing is deleted,
            and switching it back on brings it all back.
          </p>
        </div>
        <ul className="flex flex-col gap-2">
          {FEATURE_KEYS.map((f) => (
            <li key={f} className="bg-soft flex items-start gap-3 rounded-2xl px-3.5 py-2.5">
              <KitCheckbox
                id={`feature-${f}`}
                checked={!disabled.includes(f)}
                onChange={() => toggle(f)}
              />
              <label htmlFor={`feature-${f}`} className="min-w-0 cursor-pointer">
                <span className="block text-sm font-semibold">{FEATURES[f].name}</span>
                <span className="text-mute block text-xs">{FEATURES[f].description}</span>
              </label>
            </li>
          ))}
        </ul>
      </section>

      <div className="flex flex-wrap gap-2">
        <AppButton type="submit" loading={saving}>
          Save
        </AppButton>
      </div>
    </form>
  );
}

/**
 * Sets the pipeline stages and sectors to a pack's. Separate from Save and confirmed, because it
 * changes what records can be filed under.
 */
function ApplyPack({ current }: { current: string }) {
  const router = useRouter();
  const pack = packFor(current);
  const [stages, setStages] = useState(true);
  const [sectors, setSectors] = useState(true);
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();

  function apply() {
    start(async () => {
      const res = await applyIndustryPackAction({ pack: current, stages, sectors });
      setOpen(false);
      if (res.ok) {
        notify.success(`${pack.name} setup applied`);
        router.refresh();
        return;
      }
      notify.error(res.error.message);
    });
  }

  return (
    <section
      aria-labelledby="ind-apply-h"
      className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
    >
      <div>
        <h2 id="ind-apply-h" className="text-lg font-semibold">
          Start from the {pack.name.toLowerCase()} setup
        </h2>
        <p className="text-mute text-sm">
          Stages: {pack.stages.map((s) => s.name).join(", ")}, then {pack.won} or {pack.lost}.
          Sectors: {pack.sectors.join(", ")}.
        </p>
      </div>
      <div className="flex flex-wrap gap-4">
        <span className="flex items-center gap-2 text-sm">
          <KitCheckbox id="apply-stages" checked={stages} onChange={() => setStages((s) => !s)} />
          <label htmlFor="apply-stages">Pipeline stages</label>
        </span>
        <span className="flex items-center gap-2 text-sm">
          <KitCheckbox
            id="apply-sectors"
            checked={sectors}
            onChange={() => setSectors((s) => !s)}
          />
          <label htmlFor="apply-sectors">Sectors</label>
        </span>
      </div>
      <div>
        <AppButton
          type="button"
          variant="secondary"
          disabled={!stages && !sectors}
          onClick={() => setOpen(true)}
        >
          Apply
        </AppButton>
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Use the ${pack.name.toLowerCase()} setup?`}
        description="Stages named the same keep their records. A stage that still holds records cannot be removed, so move them first. Sectors in use are archived, not deleted."
        actionLabel="Apply"
        busyLabel="Applying"
        busy={busy}
        onConfirm={apply}
      />
    </section>
  );
}
