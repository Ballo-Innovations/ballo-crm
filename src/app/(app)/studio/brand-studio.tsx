"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2, X } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { cn } from "@/lib/utils";
import {
  addToBrandKitAction,
  removeFromBrandKitAction,
  saveBrandProfileAction,
} from "@/modules/studio/actions";
import { kitFilled } from "@/modules/studio/service";
import {
  BRAND_COLOURS,
  BRAND_LANGUAGES,
  BRAND_TONES,
  type BrandColour,
  type BrandExample,
  type BrandKit,
  type BrandList,
  type BrandProduct,
  type BrandProfile,
  type StudioViewer,
} from "@/modules/studio/types";

import { areaClass, fieldClass, labelClass, uid } from "./fields";

const TABS = ["Profile", "Colours", "Products", "Campaigns to copy", "Messages to avoid"] as const;
type Tab = (typeof TABS)[number];

const COLOUR_WORD: Record<BrandColour, string> = {
  primary: "Primary",
  secondary: "Secondary",
  accent: "Accent",
  neutral: "Neutral",
};

const profileOf = (k: BrandKit): BrandProfile => ({
  tagline: k.tagline,
  value: k.value,
  tones: k.tones,
  language: k.language,
  avoidWords: k.avoidWords,
  customers: k.customers,
  headingFont: k.headingFont,
  bodyFont: k.bodyFont,
  colours: k.colours,
});

type Added = { list: BrandList; item: BrandProduct | BrandExample; at?: number };

/** The brand kit the team writes to: voice, colours, products and examples, saved for everyone. */
export function BrandStudio({
  kit: saved,
  kitSaved,
  viewer,
}: {
  kit: BrandKit;
  kitSaved: boolean;
  viewer: StudioViewer;
}) {
  const router = useRouter();
  const [kit, setKit] = useState(saved);
  const [seen, setSeen] = useState(saved);
  if (seen !== saved) {
    setSeen(saved);
    setKit(saved);
  }
  const [draft, setDraft] = useState<BrandProfile | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [tab, setTab] = useState<Tab>("Profile");
  const [saving, startSaving] = useTransition();
  const edit = viewer.canEditKit;
  const b = draft ?? profileOf(kit);
  const change = (over: Partial<BrandProfile>) => {
    setDraft({ ...b, ...over });
    setErrors({});
  };
  const pct = kitFilled({ ...kit, ...b });

  function saveProfile() {
    if (!draft) return;
    const before = profileOf(kit);
    startSaving(async () => {
      const res = await saveBrandProfileAction(draft);
      if (!res.ok) {
        setErrors(res.error.fields ?? {});
        notify.error(res.error.message);
        return;
      }
      setKit(res.data);
      setDraft(null);
      notify.success("Brand kit saved for the team", {
        action: {
          label: "Undo",
          onClick: () =>
            void saveBrandProfileAction(before).then((r) => {
              if (r.ok) {
                setKit(r.data);
                notify.success("Change undone");
                router.refresh();
              } else notify.error(r.error.message);
            }),
        },
      });
      router.refresh();
    });
  }

  async function add({ list, item, at }: Added): Promise<boolean> {
    const res = await addToBrandKitAction({ list, item, at });
    if (!res.ok) {
      notify.error(res.error.message);
      return false;
    }
    setKit(res.data);
    router.refresh();
    return true;
  }

  async function remove(list: BrandList, item: BrandProduct | BrandExample, label: string) {
    const at = (kit[list] as readonly { id: string }[]).findIndex((x) => x.id === item.id);
    const res = await removeFromBrandKitAction({ list, id: item.id });
    if (!res.ok) {
      notify.error(res.error.message);
      return;
    }
    setKit(res.data);
    notify.undoable(label, () => void add({ list, item, at }));
    router.refresh();
  }

  return (
    <section
      aria-labelledby="brand-title"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="brand-title" className="text-lg font-semibold">
            Brand kit
          </h2>
          <p className="text-mute text-sm">
            {kitSaved
              ? "Brutus writes drafts in this voice and with these products. Saved for the whole team."
              : "Not set up yet. Fill it in and Brutus writes drafts in your voice, with your products."}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <div
            role="meter"
            aria-label="Profile filled in"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pct}
            className="bg-soft h-2 w-28 overflow-hidden rounded-full"
          >
            <div
              className="bg-ink h-full rounded-full transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="text-mute text-xs tabular-nums">{pct}%</span>
        </div>
      </div>

      {!edit && (
        <p className="bg-soft rounded-[16px] px-4 py-3 text-sm">
          Admins, managers and marketing change the brand kit. You can read it here.
        </p>
      )}

      <div
        role="group"
        aria-label="Parts of the brand kit"
        className="bg-soft flex max-w-full shrink-0 gap-1 self-start overflow-x-auto rounded-full p-1"
      >
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap",
              tab === t ? "bg-card shadow-sm" : "hover:bg-card/60",
            )}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "Profile" && (
        <fieldset disabled={!edit} className="grid gap-4 md:grid-cols-2">
          <legend className="sr-only">Profile</legend>
          <Field label="Tagline" id="brand-tagline" error={errors.tagline}>
            <input
              id="brand-tagline"
              value={b.tagline}
              maxLength={120}
              onChange={(e) => change({ tagline: e.target.value })}
              placeholder="Connecting Zambia's businesses"
              className={fieldClass}
              aria-invalid={!!errors.tagline}
            />
          </Field>
          <Field label="Main language" id="brand-language">
            <select
              id="brand-language"
              value={b.language}
              onChange={(e) => change({ language: e.target.value as BrandProfile["language"] })}
              className={fieldClass}
            >
              {BRAND_LANGUAGES.map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </Field>
          <Field label="What you offer" id="brand-value" error={errors.value} wide>
            <textarea
              id="brand-value"
              rows={3}
              maxLength={600}
              value={b.value}
              onChange={(e) => change({ value: e.target.value })}
              placeholder="What you do, for whom, and why it beats the alternative"
              className={areaClass}
              aria-invalid={!!errors.value}
            />
          </Field>
          <div className="md:col-span-2">
            <span id="brand-tone" className={labelClass}>
              Tone of voice
            </span>
            <div role="group" aria-labelledby="brand-tone" className="flex flex-wrap gap-2">
              {BRAND_TONES.map((t) => {
                const on = b.tones.includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={on}
                    onClick={() =>
                      change({
                        tones: BRAND_TONES.filter((x) => (x === t ? !on : b.tones.includes(x))),
                      })
                    }
                    className={cn(
                      "rounded-full border-[1.5px] px-3.5 py-2 text-sm disabled:opacity-60",
                      on ? "bg-ink text-shell border-ink" : "border-line hover:bg-soft",
                    )}
                  >
                    {t}
                  </button>
                );
              })}
            </div>
          </div>
          <ChipInput
            label="Never use these words"
            values={b.avoidWords}
            disabled={!edit}
            onChange={(avoidWords) => change({ avoidWords })}
          />
          <Field label="Who you serve" id="brand-customers" error={errors.customers}>
            <input
              id="brand-customers"
              value={b.customers}
              maxLength={300}
              onChange={(e) => change({ customers: e.target.value })}
              placeholder="Banks, mines and small businesses in Lusaka"
              className={fieldClass}
            />
          </Field>
          <Field label="Heading font" id="brand-heading-font" error={errors.headingFont}>
            <input
              id="brand-heading-font"
              value={b.headingFont}
              maxLength={60}
              onChange={(e) => change({ headingFont: e.target.value })}
              placeholder="Urbanist"
              className={fieldClass}
            />
          </Field>
          <Field label="Body font" id="brand-body-font" error={errors.bodyFont}>
            <input
              id="brand-body-font"
              value={b.bodyFont}
              maxLength={60}
              onChange={(e) => change({ bodyFont: e.target.value })}
              placeholder="Inter"
              className={fieldClass}
            />
          </Field>
        </fieldset>
      )}

      {tab === "Colours" && (
        <fieldset disabled={!edit} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <legend className="sr-only">Colours</legend>
          {BRAND_COLOURS.map((k) => {
            const error = errors[`colours.${k}`];
            const valid = /^#[0-9a-f]{6}$/i.test(b.colours[k]);
            return (
              <div key={k} className="bg-soft flex flex-col gap-2 rounded-[20px] p-3">
                <div
                  className="border-line h-20 rounded-[14px] border"
                  style={{ background: valid ? b.colours[k] : "transparent" }}
                />
                <label className="flex items-center gap-2">
                  <span className="flex-1 text-sm font-semibold">{COLOUR_WORD[k]}</span>
                  <input
                    type="color"
                    value={valid ? b.colours[k] : "#000000"}
                    onChange={(e) => change({ colours: { ...b.colours, [k]: e.target.value } })}
                    aria-label={`${COLOUR_WORD[k]} colour`}
                    className="h-8 w-10 cursor-pointer rounded"
                  />
                </label>
                <input
                  value={b.colours[k]}
                  maxLength={7}
                  onChange={(e) => change({ colours: { ...b.colours, [k]: e.target.value } })}
                  aria-label={`${COLOUR_WORD[k]} colour code`}
                  aria-invalid={!valid || !!error}
                  className={cn(fieldClass, "bg-card h-9 font-mono text-sm")}
                />
                {(error || !valid) && (
                  <p className="text-danger text-xs">{error ?? "Use a colour like #1a73e8."}</p>
                )}
              </div>
            );
          })}
        </fieldset>
      )}

      {tab === "Products" && (
        <ProductList
          items={kit.products}
          edit={edit}
          onAdd={(item) => add({ list: "products", item })}
          onRemove={(item) => void remove("products", item, `Removed ${item.name}`)}
        />
      )}
      {tab === "Campaigns to copy" && (
        <ExampleList
          items={kit.good}
          edit={edit}
          onAdd={(item) => add({ list: "good", item })}
          onRemove={(item) => void remove("good", item, "Example removed")}
          idBase="good"
          textLabel="The message"
          whyLabel="Why it worked"
          textHint="Hi, 1 Gbps fibre for K4,500 a month. Reply YES for a site survey."
          whyHint="Short, no emoji, led with the price"
          empty="No examples yet. Add a message that worked, and Brutus writes more like it."
        />
      )}
      {tab === "Messages to avoid" && (
        <ExampleList
          items={kit.bad}
          edit={edit}
          onAdd={(item) => add({ list: "bad", item })}
          onRemove={(item) => void remove("bad", item, "Example removed")}
          idBase="bad"
          textLabel="The message"
          whyLabel="What is wrong with it"
          textHint="DON'T MISS OUT!!! Cheapest deal in town"
          whyHint="Shouting, and 'cheapest' undersells us"
          empty="No examples yet. Add a message you never want to send again."
        />
      )}

      {edit && (tab === "Profile" || tab === "Colours") && (
        <div className="flex flex-wrap gap-2">
          <AppButton variant="primary" disabled={!draft || saving} onClick={saveProfile}>
            {saving ? "Saving..." : draft ? "Save brand kit" : "Saved"}
          </AppButton>
          {draft && (
            <AppButton
              variant="ghost"
              disabled={saving}
              onClick={() => {
                setDraft(null);
                setErrors({});
              }}
            >
              Discard changes
            </AppButton>
          )}
        </div>
      )}
    </section>
  );
}

function Field({
  label,
  id,
  error,
  wide,
  children,
}: {
  label: string;
  id: string;
  error?: string;
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className={cn(wide && "md:col-span-2")}>
      <label htmlFor={id} className={labelClass}>
        {label}
      </label>
      {children}
      {error && <p className="text-danger mt-1 text-xs">{error}</p>}
    </div>
  );
}

function ChipInput({
  label,
  values,
  disabled,
  onChange,
}: {
  label: string;
  values: string[];
  disabled: boolean;
  onChange: (v: string[]) => void;
}) {
  const [text, setText] = useState("");
  function add() {
    const words = text
      .split(",")
      .map((w) => w.trim().slice(0, 40))
      .filter((w) => w && !values.includes(w));
    if (words.length) onChange([...values, ...words].slice(0, 50));
    setText("");
  }
  return (
    <div>
      <label htmlFor="brand-avoid" className={labelClass}>
        {label}
      </label>
      <div className="bg-soft focus-within:border-ink flex flex-wrap items-center gap-1.5 rounded-[22px] border-[1.5px] border-transparent p-1.5">
        {values.map((v) => (
          <span
            key={v}
            className="bg-card inline-flex items-center gap-1 rounded-full py-1 pr-1 pl-3 text-sm"
          >
            {v}
            {!disabled && (
              <button
                type="button"
                aria-label={`Remove ${v}`}
                onClick={() => onChange(values.filter((x) => x !== v))}
                className="hover:bg-soft rounded-full p-1"
              >
                <X className="size-3.5" aria-hidden />
              </button>
            )}
          </span>
        ))}
        <input
          id="brand-avoid"
          value={text}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add();
            } else if (e.key === "Backspace" && !text && values.length)
              onChange(values.slice(0, -1));
          }}
          onBlur={add}
          placeholder={values.length ? "" : "cheap, guaranteed, best"}
          aria-describedby="brand-avoid-hint"
          className="h-8 min-w-[120px] flex-1 bg-transparent px-2 text-[15px] outline-none"
        />
      </div>
      <p id="brand-avoid-hint" className="text-mute mt-1 text-xs">
        Press Enter or type a comma after each word.
      </p>
    </div>
  );
}

const NO_PRODUCT = { name: "", description: "", price: "", link: "" };

function ProductList({
  items,
  edit,
  onAdd,
  onRemove,
}: {
  items: BrandProduct[];
  edit: boolean;
  onAdd: (p: BrandProduct) => Promise<boolean>;
  onRemove: (p: BrandProduct) => void;
}) {
  const [p, setP] = useState(NO_PRODUCT);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const badLink = !!p.link.trim() && !/^https?:\/\/\S+$/i.test(p.link.trim());
  return (
    <div className={cn("grid gap-4", edit && "lg:grid-cols-2")}>
      {edit && (
        <form
          className="bg-soft flex flex-col gap-3 self-start rounded-[20px] p-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setTried(true);
            if (!p.name.trim() || badLink) return;
            setBusy(true);
            const ok = await onAdd({ ...p, id: uid("pr"), name: p.name.trim() });
            setBusy(false);
            if (!ok) return;
            setP(NO_PRODUCT);
            setTried(false);
            notify.success("Product added to the kit");
          }}
        >
          <div>
            <label htmlFor="product-name" className={labelClass}>
              Name
            </label>
            <input
              id="product-name"
              value={p.name}
              maxLength={120}
              onChange={(e) => setP({ ...p, name: e.target.value })}
              placeholder="Dedicated internet 100 Mbps"
              className={cn(fieldClass, "bg-card")}
              aria-invalid={tried && !p.name.trim()}
            />
            {tried && !p.name.trim() && (
              <p className="text-danger mt-1 text-xs">Give the product a name.</p>
            )}
          </div>
          <div>
            <label htmlFor="product-description" className={labelClass}>
              Description
            </label>
            <textarea
              id="product-description"
              rows={2}
              maxLength={600}
              value={p.description}
              onChange={(e) => setP({ ...p, description: e.target.value })}
              className={cn(areaClass, "bg-card")}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="product-price" className={labelClass}>
                Price
              </label>
              <input
                id="product-price"
                value={p.price}
                maxLength={60}
                onChange={(e) => setP({ ...p, price: e.target.value })}
                placeholder="K4,500 a month"
                className={cn(fieldClass, "bg-card")}
              />
            </div>
            <div>
              <label htmlFor="product-link" className={labelClass}>
                Link
              </label>
              <input
                id="product-link"
                value={p.link}
                maxLength={300}
                onChange={(e) => setP({ ...p, link: e.target.value })}
                placeholder="https://..."
                inputMode="url"
                className={cn(fieldClass, "bg-card")}
                aria-invalid={tried && badLink}
              />
              {tried && badLink && (
                <p className="text-danger mt-1 text-xs">
                  Use a web address that starts with https://
                </p>
              )}
            </div>
          </div>
          <AppButton type="submit" variant="primary" icon={Plus} disabled={busy}>
            {busy ? "Adding..." : "Add product"}
          </AppButton>
        </form>
      )}
      <ul className="flex flex-col gap-2">
        {items.length === 0 ? (
          <li className="text-mute py-8 text-center text-sm">
            No products yet. Brutus can mention them by name and price.
          </li>
        ) : (
          items.map((x) => (
            <li key={x.id} className="bg-soft flex items-start gap-2 rounded-[20px] p-4">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{x.name}</p>
                {x.price && <p className="text-sm">{x.price}</p>}
                {x.description && <p className="text-mute text-sm">{x.description}</p>}
                {x.link && <p className="text-mute truncate text-xs">{x.link}</p>}
              </div>
              {edit && (
                <AppButton
                  size="sm"
                  variant="ghost"
                  icon={Trash2}
                  aria-label={`Remove ${x.name}`}
                  onClick={() => onRemove(x)}
                />
              )}
            </li>
          ))
        )}
      </ul>
    </div>
  );
}

function ExampleList({
  items,
  edit,
  onAdd,
  onRemove,
  idBase,
  textLabel,
  whyLabel,
  textHint,
  whyHint,
  empty,
}: {
  idBase: string;
  items: BrandExample[];
  edit: boolean;
  onAdd: (e: BrandExample) => Promise<boolean>;
  onRemove: (e: BrandExample) => void;
  textLabel: string;
  whyLabel: string;
  textHint: string;
  whyHint: string;
  empty: string;
}) {
  const [text, setText] = useState("");
  const [why, setWhy] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className={cn("grid gap-4", edit && "lg:grid-cols-2")}>
      {edit && (
        <form
          className="bg-soft flex flex-col gap-3 self-start rounded-[20px] p-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!text.trim()) return;
            setBusy(true);
            const ok = await onAdd({ id: uid("x"), text: text.trim(), why: why.trim() });
            setBusy(false);
            if (!ok) return;
            setText("");
            setWhy("");
            notify.success("Example added to the kit");
          }}
        >
          <div>
            <label htmlFor={`${idBase}-text`} className={labelClass}>
              {textLabel}
            </label>
            <textarea
              id={`${idBase}-text`}
              rows={3}
              maxLength={1000}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={textHint}
              className={cn(areaClass, "bg-card")}
            />
          </div>
          <div>
            <label htmlFor={`${idBase}-why`} className={labelClass}>
              {whyLabel}
            </label>
            <input
              id={`${idBase}-why`}
              value={why}
              maxLength={300}
              onChange={(e) => setWhy(e.target.value)}
              placeholder={whyHint}
              className={cn(fieldClass, "bg-card")}
            />
          </div>
          <AppButton type="submit" variant="primary" icon={Plus} disabled={!text.trim() || busy}>
            {busy ? "Adding..." : "Add example"}
          </AppButton>
        </form>
      )}
      <ul className="flex flex-col gap-2">
        {items.length === 0 ? (
          <li className="text-mute py-8 text-center text-sm">{empty}</li>
        ) : (
          items.map((x) => (
            <li key={x.id} className="bg-soft flex items-start gap-2 rounded-[20px] p-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm whitespace-pre-wrap">{x.text}</p>
                {x.why && <p className="text-mute mt-1 text-xs">{x.why}</p>}
              </div>
              {edit && (
                <AppButton
                  size="sm"
                  variant="ghost"
                  icon={Trash2}
                  aria-label="Remove this example"
                  onClick={() => onRemove(x)}
                />
              )}
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
