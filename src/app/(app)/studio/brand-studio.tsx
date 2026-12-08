"use client";

import { useState } from "react";
import { Plus, Trash2, X } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { cn } from "@/lib/utils";

import { areaClass, fieldClass, labelClass, uid, useStored } from "./store";

type Brand = {
  tagline: string;
  value: string;
  tone: string;
  language: string;
  avoidWords: string[];
  primary: string;
  secondary: string;
  accent: string;
  neutral: string;
  headingFont: string;
  bodyFont: string;
  customers: string;
};
type Product = { id: string; name: string; description: string; price: string; link: string };
type Example = { id: string; text: string; why: string };

const EMPTY: Brand = {
  tagline: "",
  value: "",
  tone: "",
  language: "English",
  avoidWords: [],
  primary: "#111111",
  secondary: "#b7e34c",
  accent: "#1a73e8",
  neutral: "#f2f2ee",
  headingFont: "",
  bodyFont: "",
  customers: "",
};

const TONES = ["Friendly", "Professional", "Direct", "Warm", "Playful", "Formal"];
const TABS = ["Profile", "Colours", "Products", "Campaigns to copy", "Messages to avoid"] as const;
type Tab = (typeof TABS)[number];

/** The brand kit every template and draft follows: voice, colours, products and examples. */
export function BrandStudio() {
  const [brand, setBrand] = useStored<Brand>("brand", EMPTY);
  const [draft, setDraft] = useState<Brand | null>(null);
  const [tab, setTab] = useState<Tab>("Profile");
  const [products, setProducts] = useStored<Product[]>("products", []);
  const [good, setGood] = useStored<Example[]>("good", []);
  const [bad, setBad] = useStored<Example[]>("bad", []);
  const b = draft ?? brand;
  const edit = (over: Partial<Brand>) => setDraft({ ...b, ...over });

  const filled = [
    b.tagline,
    b.value,
    b.tone,
    b.customers,
    b.headingFont,
    b.bodyFont,
    b.avoidWords.length ? "x" : "",
  ].filter((x) => x.trim()).length;
  const pct = Math.round((filled / 7) * 100);

  return (
    <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-semibold">Brand kit</h2>
          <p className="text-mute text-sm">
            Drafts and templates follow this voice and these colours.
          </p>
        </div>
        <div className="flex items-center gap-2" aria-label={`Profile ${pct}% complete`}>
          <div className="bg-soft h-2 w-28 overflow-hidden rounded-full">
            <div
              className="bg-ink h-full rounded-full transition-all"
              style={{ width: `${pct}%` }}
            />
          </div>
          <span className="text-mute text-xs tabular-nums">{pct}%</span>
        </div>
      </div>

      <div className="bg-soft flex max-w-full gap-1 self-start overflow-x-auto rounded-full p-1">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            onClick={() => setTab(t)}
            className={cn(
              "rounded-full px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap",
              tab === t ? "bg-card shadow-sm" : "",
            )}
          >
            {t}
          </button>
        ))}
      </div>

      {tab === "Profile" && (
        <div className="grid gap-4 md:grid-cols-2">
          <label>
            <span className={labelClass}>Tagline</span>
            <input
              value={b.tagline}
              onChange={(e) => edit({ tagline: e.target.value })}
              placeholder="Connecting Zambia's businesses"
              className={fieldClass}
            />
          </label>
          <label>
            <span className={labelClass}>Main language</span>
            <select
              value={b.language}
              onChange={(e) => edit({ language: e.target.value })}
              className={fieldClass}
            >
              {["English", "Bemba", "Nyanja", "Tonga", "Lozi", "French"].map((l) => (
                <option key={l}>{l}</option>
              ))}
            </select>
          </label>
          <label className="md:col-span-2">
            <span className={labelClass}>Value proposition</span>
            <textarea
              rows={3}
              value={b.value}
              onChange={(e) => edit({ value: e.target.value })}
              placeholder="What you do, for whom, and why it beats the alternative"
              className={areaClass}
            />
          </label>
          <div className="md:col-span-2">
            <span className={labelClass}>Tone of voice</span>
            <div className="flex flex-wrap gap-2">
              {TONES.map((t) => {
                const on = b.tone.split(", ").includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      const set = b.tone ? b.tone.split(", ") : [];
                      edit({ tone: (on ? set.filter((x) => x !== t) : [...set, t]).join(", ") });
                    }}
                    className={cn(
                      "rounded-full border-[1.5px] px-3.5 py-2 text-sm",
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
            onChange={(avoidWords) => edit({ avoidWords })}
          />
          <label>
            <span className={labelClass}>Target customers</span>
            <input
              value={b.customers}
              onChange={(e) => edit({ customers: e.target.value })}
              placeholder="Banks, mines and SMEs in Lusaka and the Copperbelt"
              className={fieldClass}
            />
          </label>
          <label>
            <span className={labelClass}>Heading font</span>
            <input
              value={b.headingFont}
              onChange={(e) => edit({ headingFont: e.target.value })}
              placeholder="Urbanist"
              className={fieldClass}
            />
          </label>
          <label>
            <span className={labelClass}>Body font</span>
            <input
              value={b.bodyFont}
              onChange={(e) => edit({ bodyFont: e.target.value })}
              placeholder="Inter"
              className={fieldClass}
            />
          </label>
        </div>
      )}

      {tab === "Colours" && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {(["primary", "secondary", "accent", "neutral"] as const).map((k) => (
            <div key={k} className="bg-soft flex flex-col gap-2 rounded-[20px] p-3">
              <div className="h-20 rounded-[14px] border" style={{ background: b[k] }} />
              <label className="flex items-center gap-2">
                <span className="flex-1 text-sm font-semibold capitalize">{k}</span>
                <input
                  type="color"
                  value={b[k]}
                  onChange={(e) => edit({ [k]: e.target.value })}
                  aria-label={`${k} colour`}
                  className="h-8 w-10 cursor-pointer rounded"
                />
              </label>
              <input
                value={b[k]}
                onChange={(e) => edit({ [k]: e.target.value })}
                aria-label={`${k} hex`}
                aria-invalid={!/^#[0-9a-f]{6}$/i.test(b[k])}
                className={cn(fieldClass, "bg-card h-9 font-mono text-sm")}
              />
            </div>
          ))}
        </div>
      )}

      {tab === "Products" && <ProductList items={products} onChange={setProducts} />}
      {tab === "Campaigns to copy" && (
        <ExampleList
          items={good}
          onChange={setGood}
          textLabel="The message"
          whyLabel="Why it worked"
          textHint="Hi @name, 1 Gbps fibre for K4,500 a month. Reply YES for a site survey."
          whyHint="Short, no emoji, led with the price"
        />
      )}
      {tab === "Messages to avoid" && (
        <ExampleList
          items={bad}
          onChange={setBad}
          textLabel="The message"
          whyLabel="What is wrong with it"
          textHint="DON'T MISS OUT!!! Cheapest deal in town 🔥🔥"
          whyHint="Shouting, and 'cheapest' undersells us"
        />
      )}

      {(tab === "Profile" || tab === "Colours") && (
        <div className="flex flex-wrap gap-2">
          <AppButton
            variant="primary"
            disabled={!draft}
            onClick={() => {
              if (!draft) return;
              setBrand(draft);
              setDraft(null);
              notify.success("Brand kit saved");
            }}
          >
            {draft ? "Save brand kit" : "Saved"}
          </AppButton>
          {draft && (
            <AppButton variant="ghost" onClick={() => setDraft(null)}>
              Discard changes
            </AppButton>
          )}
        </div>
      )}
    </section>
  );
}

function ChipInput({
  label,
  values,
  onChange,
}: {
  label: string;
  values: string[];
  onChange: (v: string[]) => void;
}) {
  const [text, setText] = useState("");
  function add() {
    const words = text
      .split(",")
      .map((w) => w.trim())
      .filter((w) => w && !values.includes(w));
    if (words.length) onChange([...values, ...words]);
    setText("");
  }
  return (
    <div>
      <label htmlFor="avoid" className={labelClass}>
        {label}
      </label>
      <div className="bg-soft focus-within:border-ink flex flex-wrap items-center gap-1.5 rounded-[22px] border-[1.5px] border-transparent p-1.5">
        {values.map((v) => (
          <span
            key={v}
            className="bg-card inline-flex items-center gap-1 rounded-full py-1 pr-1 pl-3 text-sm"
          >
            {v}
            <button
              type="button"
              aria-label={`Remove ${v}`}
              onClick={() => onChange(values.filter((x) => x !== v))}
              className="hover:bg-soft rounded-full p-0.5"
            >
              <X className="size-3.5" />
            </button>
          </span>
        ))}
        <input
          id="avoid"
          value={text}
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
          className="h-8 min-w-[120px] flex-1 bg-transparent px-2 text-[15px] outline-none"
        />
      </div>
    </div>
  );
}

function ProductList({ items, onChange }: { items: Product[]; onChange: (p: Product[]) => void }) {
  const [p, setP] = useState<Omit<Product, "id">>({
    name: "",
    description: "",
    price: "",
    link: "",
  });
  const [tried, setTried] = useState(false);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <form
        className="bg-soft flex flex-col gap-3 rounded-[20px] p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (!p.name.trim()) return;
          onChange([{ ...p, id: uid("pr"), name: p.name.trim() }, ...items]);
          setP({ name: "", description: "", price: "", link: "" });
          setTried(false);
          notify.success("Product added");
        }}
      >
        <label>
          <span className={labelClass}>Name</span>
          <input
            value={p.name}
            onChange={(e) => setP({ ...p, name: e.target.value })}
            placeholder="Dedicated internet 100 Mbps"
            className={cn(fieldClass, "bg-card")}
            aria-invalid={tried && !p.name.trim()}
          />
          {tried && !p.name.trim() && (
            <span className="text-danger mt-1 block text-xs">Give the product a name.</span>
          )}
        </label>
        <label>
          <span className={labelClass}>Description</span>
          <textarea
            rows={2}
            value={p.description}
            onChange={(e) => setP({ ...p, description: e.target.value })}
            className={cn(areaClass, "bg-card")}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            <span className={labelClass}>Price</span>
            <input
              value={p.price}
              onChange={(e) => setP({ ...p, price: e.target.value })}
              placeholder="K4,500 / month"
              className={cn(fieldClass, "bg-card")}
            />
          </label>
          <label>
            <span className={labelClass}>Link</span>
            <input
              value={p.link}
              onChange={(e) => setP({ ...p, link: e.target.value })}
              placeholder="https://..."
              inputMode="url"
              className={cn(fieldClass, "bg-card")}
            />
          </label>
        </div>
        <AppButton type="submit" variant="primary" icon={Plus}>
          Add product
        </AppButton>
      </form>
      <ul className="flex flex-col gap-2">
        {items.length === 0 ? (
          <li className="text-mute py-8 text-center text-sm">
            No products yet. Drafts can mention them by name and price.
          </li>
        ) : (
          items.map((x) => (
            <li key={x.id} className="bg-soft flex items-start gap-2 rounded-[20px] p-4">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{x.name}</p>
                {x.price && <p className="text-sm">{x.price}</p>}
                {x.description && <p className="text-mute text-sm">{x.description}</p>}
              </div>
              <AppButton
                size="sm"
                variant="ghost"
                icon={Trash2}
                aria-label={`Delete ${x.name}`}
                onClick={() => {
                  onChange(items.filter((y) => y.id !== x.id));
                  notify.undoable(`Deleted ${x.name}`, () => onChange(items));
                }}
              />
            </li>
          ))
        )}
      </ul>
    </div>
  );
}

function ExampleList({
  items,
  onChange,
  textLabel,
  whyLabel,
  textHint,
  whyHint,
}: {
  items: Example[];
  onChange: (e: Example[]) => void;
  textLabel: string;
  whyLabel: string;
  textHint: string;
  whyHint: string;
}) {
  const [text, setText] = useState("");
  const [why, setWhy] = useState("");
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <form
        className="bg-soft flex flex-col gap-3 rounded-[20px] p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) return;
          onChange([{ id: uid("x"), text: text.trim(), why: why.trim() }, ...items]);
          setText("");
          setWhy("");
          notify.success("Example added");
        }}
      >
        <label>
          <span className={labelClass}>{textLabel}</span>
          <textarea
            rows={3}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={textHint}
            className={cn(areaClass, "bg-card")}
          />
        </label>
        <label>
          <span className={labelClass}>{whyLabel}</span>
          <input
            value={why}
            onChange={(e) => setWhy(e.target.value)}
            placeholder={whyHint}
            className={cn(fieldClass, "bg-card")}
          />
        </label>
        <AppButton type="submit" variant="primary" icon={Plus} disabled={!text.trim()}>
          Add example
        </AppButton>
      </form>
      <ul className="flex flex-col gap-2">
        {items.length === 0 ? (
          <li className="text-mute py-8 text-center text-sm">No examples yet.</li>
        ) : (
          items.map((x) => (
            <li key={x.id} className="bg-soft flex items-start gap-2 rounded-[20px] p-4">
              <div className="min-w-0 flex-1">
                <p className="text-sm whitespace-pre-wrap">{x.text}</p>
                {x.why && <p className="text-mute mt-1 text-xs">{x.why}</p>}
              </div>
              <AppButton
                size="sm"
                variant="ghost"
                icon={Trash2}
                aria-label="Delete example"
                onClick={() => {
                  onChange(items.filter((y) => y.id !== x.id));
                  notify.undoable("Example deleted", () => onChange(items));
                }}
              />
            </li>
          ))
        )}
      </ul>
    </div>
  );
}
