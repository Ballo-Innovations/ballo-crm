"use client";

import { useId, useState, useTransition } from "react";

import { GoalUnitChoice, ServesChoice, type ServesValue } from "@/app/onboarding/review-parts";
import type { GoalUnit } from "@/lib/goal-unit";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { ErrorState, LoaderPill } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import {
  applyIndustryDraftAction,
  applyIndustryPackAction,
  draftIndustryProfileAction,
  saveIndustrySettingsAction,
} from "@/modules/industry/actions";
import type { IndustryDraft } from "@/modules/industry/mutations";
import {
  KIT_PART_LABEL,
  KIT_PARTS,
  kitFor,
  type KitPart,
  type PackKit,
} from "@/modules/industry/kits";
import { PACKS } from "@/modules/industry/packs";
import {
  overridesFromVocabulary,
  packFor,
  resolveVocabulary,
  scoringProfileFor,
} from "@/modules/industry/service";
import { OPTIONAL_FACTORS, type OptionalFactor } from "@/modules/intelligence/types";
import {
  FEATURE_KEYS,
  FEATURES,
  LABEL_GROUPS,
  NOUN_KEYS,
  type FeatureKey,
  type IndustrySettings,
  type KitResult,
  type LabelGroup,
  type NounKey,
  type Vocabulary,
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
  sector: "The groups you sort them into",
  event: "Something people come to, with a check-in",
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

function IndustryForm({ settings }: { settings: IndustrySettings }) {
  const router = useRouter();
  const packId = useId();
  const [pack, setPack] = useState(settings.pack);
  const [words, setWords] = useState<Vocabulary>(() =>
    resolveVocabulary(settings.pack, settings.overrides),
  );
  const [disabled, setDisabled] = useState<FeatureKey[]>(settings.disabledFeatures);
  const [serves, setServes] = useState<ServesValue>(settings.serves);
  const [goalUnit, setGoalUnit] = useState<GoalUnit | null>(settings.goalUnit);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();
  const [draft, setDraft] = useState<IndustryDraft | null>(null);
  const chosen = packFor(pack);

  /** Fills the form with Brutus's draft; nothing is saved until Save. */
  function takeDraft(d: IndustryDraft) {
    setDraft(d);
    setPack(d.profile.pack);
    setWords(resolveVocabulary(d.profile.pack, d.profile.vocabulary));
    setDisabled([...d.profile.disabledFeatures]);
    setServes(d.profile.serves);
    setGoalUnit(d.profile.goalUnit);
    setErrors({});
  }

  function pickPack(key: string) {
    // A new pack starts from its own words and features; the admin can then change them.
    setPack(key);
    setWords(resolveVocabulary(key));
    setDisabled([...packFor(key).disabledFeatures]);
    setServes(packFor(key).serves);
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
        vocabulary: overridesFromVocabulary(pack, words),
        disabledFeatures: FEATURE_KEYS.filter((f) => disabled.includes(f)),
        serves,
        goalUnit,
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
      <BrutusSetup description={settings.description} onDraft={takeDraft} />
      {draft && <DraftReview key={JSON.stringify(draft)} draft={draft} />}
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
        <ServesChoice value={serves} onChange={setServes} />
        <GoalUnitChoice value={goalUnit} onChange={setGoalUnit} errors={errors} />
        <p className="text-mute text-sm" data-testid="pack-description">
          {chosen.description}
        </p>
        <div className="max-w-[420px]">
          <PillField
            label="What you are, in a few words"
            name="kind"
            value={words.kind}
            onChange={(e) => setWords((w) => ({ ...w, kind: e.target.value }))}
            error={errors["vocabulary.kind"]}
            maxLength={40}
          />
        </div>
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
        <ScoringNote pack={pack} disabled={disabled} />
      </section>

      <div className="flex flex-wrap gap-2">
        <AppButton type="submit" loading={saving}>
          Save
        </AppButton>
      </div>
    </form>
  );
}

/** What each score factor that can be left out is called in a sentence. */
const FACTOR_WORDS: Record<OptionalFactor, string> = {
  committee: "who is involved in the decision",
  size: "whether the value is usual for its sector",
  health: "the health of the relationship",
  competitor: "whether a competitor is in the running",
  budget: "whether the budget is confirmed",
};

const sentenceList = (items: string[]) =>
  items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}` : items[0];

/**
 * E22-07: what a score counts for this organisation, as the pack and the features above stand
 * right now, so switching a feature off shows what it does to scoring before it is saved.
 */
function ScoringNote({ pack, disabled }: { pack: string; disabled: readonly FeatureKey[] }) {
  const { off } = scoringProfileFor(pack, disabled);
  const counted = OPTIONAL_FACTORS.filter((f) => !off.includes(f)).map((f) => FACTOR_WORDS[f]);
  return (
    <p data-testid="scoring-note" className="bg-main text-mute rounded-2xl px-4 py-3 text-sm">
      <span className="text-ink font-semibold">How scores are worked out. </span>
      Every score counts the stage, how engaged the people are and how recent the last activity was
      {counted.length ? `, plus ${sentenceList(counted)}` : ""}.
      {off.length > 0 && ` Not counted for you: ${sentenceList(off.map((f) => FACTOR_WORDS[f]))}.`}{" "}
      Saving a change here rescores your open records.
    </p>
  );
}

/**
 * Set up with Brutus (E20-14): the admin describes the organisation and Brutus drafts its words,
 * features, stages and sectors. The draft fills the form below for review; nothing is saved here.
 */
function BrutusSetup({
  description,
  onDraft,
}: {
  description: string;
  onDraft: (d: IndustryDraft) => void;
}) {
  const id = useId();
  const [text, setText] = useState(description);
  const [error, setError] = useState<string | undefined>();
  const [busy, start] = useTransition();

  function ask() {
    start(async () => {
      const res = await draftIndustryProfileAction({ description: text });
      if (!res.ok) {
        setError(res.error.fields?.description ?? res.error.message);
        return;
      }
      setError(undefined);
      onDraft(res.data);
      if (res.data.source === "ai")
        notify.success("Brutus drafted your setup. Check it, then save.");
      else notify.info("Brutus is not available, so we started from the closest template.");
    });
  }

  return (
    <section
      aria-labelledby="ind-brutus-h"
      className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
    >
      <div>
        <h2 id="ind-brutus-h" className="text-lg font-semibold">
          Set up with Brutus
        </h2>
        <p className="text-mute text-sm">
          Describe your organisation, whatever it is. Brutus suggests the words, the features to
          keep, the stages and the groups. You check everything before it changes.
        </p>
      </div>
      <label htmlFor={id} className="text-[13px] font-semibold">
        What you do and for whom
      </label>
      <textarea
        id={id}
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={3}
        maxLength={600}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        placeholder="For example: A youth football club in Kabwe with teams from under 10s to seniors. Parents register their children for trials and the season."
        className="bg-soft focus:border-ink focus:bg-card aria-invalid:border-danger rounded-2xl border-[1.5px] border-transparent px-[18px] py-3 text-[15px] outline-none"
      />
      {error && (
        <p id={`${id}-err`} className="text-danger text-xs">
          {error}
        </p>
      )}
      <div>
        <AppButton type="button" loading={busy} onClick={ask}>
          {busy ? "Brutus is thinking" : "Draft with Brutus"}
        </AppButton>
      </div>
    </section>
  );
}

/** The stages and sectors in Brutus's draft, applied only if the admin ticks and confirms. */
function DraftReview({ draft }: { draft: IndustryDraft }) {
  const router = useRouter();
  const [stages, setStages] = useState(true);
  const [sectors, setSectors] = useState(draft.sectors.length > 0);
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  const open_ = draft.stages.slice(0, -2);
  const [won, lost] = draft.stages.slice(-2);

  function apply() {
    start(async () => {
      const res = await applyIndustryDraftAction({
        ...(stages ? { stages: draft.stages } : {}),
        ...(sectors ? { sectors: draft.sectors } : {}),
      });
      setOpen(false);
      if (res.ok) {
        notify.success("Stages and groups applied");
        router.refresh();
        return;
      }
      notify.error(res.error.message);
    });
  }

  return (
    <section
      aria-labelledby="ind-draft-h"
      data-testid="industry-draft"
      className="bg-card rounded-card border-signal flex flex-col gap-3 border-2 p-4 md:p-[26px]"
    >
      <div>
        <p className="text-mute text-xs font-semibold">
          {draft.source === "ai" ? "Suggested by Brutus" : "Template"}
        </p>
        <h2 id="ind-draft-h" className="text-lg font-semibold">
          {draft.profile.vocabulary.kind ?? packFor(draft.profile.pack).name}
        </h2>
        <p className="text-mute text-sm">
          The words and features below are filled in from this draft: change anything, then Save.
          The stages and groups change only when you apply them here.
        </p>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-x-4">
        <dt className="font-semibold">Stages</dt>
        <dd className="text-mute">
          {open_.map((s) => s.name).join(", ")}
          {won && lost ? `, then ${won.name} or ${lost.name}` : ""}
        </dd>
        <dt className="font-semibold">Groups</dt>
        <dd className="text-mute">{draft.sectors.join(", ") || "None suggested"}</dd>
      </dl>
      <div className="flex flex-wrap gap-4">
        <span className="flex items-center gap-2 text-sm">
          <KitCheckbox id="draft-stages" checked={stages} onChange={() => setStages((s) => !s)} />
          <label htmlFor="draft-stages">Use these stages</label>
        </span>
        {draft.sectors.length > 0 && (
          <span className="flex items-center gap-2 text-sm">
            <KitCheckbox
              id="draft-sectors"
              checked={sectors}
              onChange={() => setSectors((s) => !s)}
            />
            <label htmlFor="draft-sectors">Use these groups</label>
          </span>
        )}
      </div>
      <div>
        <AppButton
          type="button"
          variant="secondary"
          disabled={!stages && !sectors}
          onClick={() => setOpen(true)}
        >
          Apply stages and groups
        </AppButton>
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Use Brutus's stages and groups?"
        description="Stages named the same keep their records. A stage that still holds records cannot be removed, so move them first. Groups in use are archived, not deleted."
        actionLabel="Apply"
        busyLabel="Applying"
        busy={busy}
        onConfirm={apply}
      />
    </section>
  );
}

/** What each part of a kit holds, by name, for the list under its checkbox. */
function kitNames(kit: PackKit, part: KitPart): string[] {
  switch (part) {
    case "recordTypes":
      return kit.recordTypes.map((t) => t.nameMany);
    case "customFields":
      return kit.customFields.map((f) => f.label);
    case "pipelines":
      return kit.pipelines.map((p) => p.name);
    case "rules":
      return kit.rules.map((r) => r.name);
    case "templates":
      return kit.templates.map((t) => t.name);
    case "reports":
      return kit.reports.map((r) => r.name);
  }
}

/** "2 record types and 3 custom fields added. 1 already there." from what the apply did. */
function kitSummary(result: KitResult): { added: string; notes: string[] } {
  const added: string[] = [];
  const notes: string[] = [];
  let skipped = 0;
  for (const part of KIT_PARTS) {
    const r = result[part];
    if (!r) continue;
    const label = KIT_PART_LABEL[part];
    if (r.added) added.push(`${r.added} ${r.added === 1 ? label.one : label.many}`);
    skipped += r.skipped;
    if (r.limited) notes.push(`Your plan's limit on ${label.many} was reached.`);
  }
  if (skipped)
    notes.unshift(`${skipped} already there, left as ${skipped === 1 ? "it is" : "they are"}.`);
  const list =
    added.length > 1 ? `${added.slice(0, -1).join(", ")} and ${added[added.length - 1]}` : added[0];
  return { added: list ? `${list} added` : "", notes };
}

/**
 * Sets the pipeline stages and sectors to a pack's, and adds the parts of its kit the admin
 * picks (E22-06): record types, custom fields, a second pipeline, automations, message templates
 * and reports. Separate from Save and confirmed, because it changes what records can be filed
 * under. The kit only ever adds: nothing the organisation has is changed or removed.
 */
function ApplyPack({ current }: { current: string }) {
  const router = useRouter();
  const pack = packFor(current);
  const kit = kitFor(current);
  const parts = KIT_PARTS.filter((p) => kit[p].length > 0);
  const [stages, setStages] = useState(false);
  const [sectors, setSectors] = useState(false);
  const [picked, setPicked] = useState<KitPart[]>(parts);
  const [open, setOpen] = useState(false);
  const [busy, start] = useTransition();
  const nothing = !stages && !sectors && picked.length === 0;
  const toggle = (part: KitPart) =>
    setPicked((all) => (all.includes(part) ? all.filter((p) => p !== part) : [...all, part]));

  function apply() {
    start(async () => {
      const res = await applyIndustryPackAction({ pack: current, stages, sectors, kit: picked });
      setOpen(false);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      const summary = kitSummary(res.data.kit);
      const what = [res.data.stages ? "stages" : "", res.data.sectors ? "sectors" : ""].filter(
        Boolean,
      );
      const lines = [
        what.length ? `${pack.name} ${what.join(" and ")} applied` : "",
        summary.added,
        ...summary.notes,
      ].filter(Boolean);
      notify.success(lines.length ? `${lines.join(". ")}.` : `${pack.name} setup applied`);
      router.refresh();
    });
  }

  return (
    <section
      aria-labelledby="ind-apply-h"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div>
        <h2 id="ind-apply-h" className="text-lg font-semibold">
          Start from the {pack.name.toLowerCase()} setup
        </h2>
        <p className="text-mute mt-1 max-w-[720px] text-sm leading-normal">
          What a {pack.name.toLowerCase()} usually needs, ready to use. Pick the parts you want.
          {parts.length > 0 &&
            " Adding never changes or removes anything you already have, and automations arrive switched off."}
        </p>
      </div>
      {parts.length > 0 && (
        <fieldset className="flex flex-col gap-3">
          <legend className="pb-2 text-[13px] font-semibold">Add to your workspace</legend>
          {parts.map((part) => {
            const id = `apply-kit-${part}`;
            const label = KIT_PART_LABEL[part];
            const count = kit[part].length;
            return (
              <div key={part} className="flex items-start gap-2.5 text-sm">
                <KitCheckbox
                  id={id}
                  checked={picked.includes(part)}
                  onChange={() => toggle(part)}
                />
                <div className="min-w-0">
                  <label htmlFor={id} className="font-semibold">
                    {count} {count === 1 ? label.one : label.many}
                  </label>
                  <p className="text-mute leading-normal">{kitNames(kit, part).join(", ")}</p>
                </div>
              </div>
            );
          })}
        </fieldset>
      )}
      <fieldset className="flex flex-col gap-3">
        <legend className="pb-2 text-[13px] font-semibold">Replace what you have</legend>
        <div className="flex items-start gap-2.5 text-sm">
          <KitCheckbox id="apply-stages" checked={stages} onChange={() => setStages((s) => !s)} />
          <div className="min-w-0">
            <label htmlFor="apply-stages" className="font-semibold">
              Pipeline stages
            </label>
            <p className="text-mute leading-normal">
              {pack.stages.map((s) => s.name).join(", ")}, then {pack.won} or {pack.lost}.
            </p>
          </div>
        </div>
        <div className="flex items-start gap-2.5 text-sm">
          <KitCheckbox
            id="apply-sectors"
            checked={sectors}
            onChange={() => setSectors((s) => !s)}
          />
          <div className="min-w-0">
            <label htmlFor="apply-sectors" className="font-semibold">
              Sectors
            </label>
            <p className="text-mute leading-normal">{pack.sectors.join(", ")}.</p>
          </div>
        </div>
      </fieldset>
      <div>
        <AppButton
          type="button"
          variant="secondary"
          disabled={nothing}
          onClick={() => setOpen(true)}
        >
          Apply
        </AppButton>
      </div>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title={`Use the ${pack.name.toLowerCase()} setup?`}
        description={
          stages || sectors
            ? "Stages named the same keep their records. A stage that still holds records cannot be removed, so move them first. Sectors in use are archived, not deleted. Anything added is new: nothing else you have changes."
            : "The parts you picked are added. Nothing you already have is changed or removed, and anything with the same name is left as it is."
        }
        actionLabel="Apply"
        busyLabel="Applying"
        busy={busy}
        onConfirm={apply}
      />
    </section>
  );
}
