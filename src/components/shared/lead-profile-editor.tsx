"use client";

import type { Sector } from "@prisma/client";

import { cn } from "@/lib/utils";
import { SECTOR_LABEL, SECTORS } from "@/modules/accounts/types";
import type { LeadProfileForm } from "@/modules/lead-profile/service";
import { SIZE_BANDS, type TextList } from "@/modules/lead-profile/types";

export type ProfileErrors = Record<string, string>;

const LIST_FIELDS: Record<TextList, { label: string; hint: string; placeholder: string }> = {
  buyerRoles: {
    label: "Buyer roles",
    hint: "Who signs off on what you sell.",
    placeholder: "IT Manager\nProcurement Manager",
  },
  countries: { label: "Countries", hint: "Where you sell.", placeholder: "Zambia" },
  regions: { label: "Regions or provinces", hint: "", placeholder: "Copperbelt\nLusaka" },
  towns: { label: "Towns", hint: "", placeholder: "Lusaka\nKitwe\nNdola" },
  signals: {
    label: "Buying signals",
    hint: "Events that mean someone needs you.",
    placeholder: "new branch opening\ntower rollout",
  },
  searchPhrases: {
    label: "Search phrases",
    hint: "What a buyer would search for. Lead sources search with these.",
    placeholder: "dedicated fibre internet",
  },
  keywords: { label: "Keywords", hint: "", placeholder: "fibre\nconnectivity" },
  competitors: { label: "Competitors", hint: "Never suggested as leads.", placeholder: "" },
  partners: { label: "Partners", hint: "Never suggested as leads.", placeholder: "" },
  exampleCustomers: {
    label: "Example customers",
    hint: "Customers like the ones you want more of.",
    placeholder: "",
  },
};

const GROUPS: { title: string; lists: TextList[] }[] = [
  { title: "Who buys", lists: ["buyerRoles"] },
  { title: "Where", lists: ["countries", "regions", "towns"] },
  { title: "How to find them", lists: ["signals", "searchPhrases", "keywords"] },
  { title: "Leave out", lists: ["competitors", "partners"] },
  { title: "Examples", lists: ["exampleCustomers"] },
];

/**
 * The lead profile editor (E13-45): Settings, Lead profile and the onboarding step use the same
 * one, so both are held to the same rules. Picked values are toggle pills; typed lists are one
 * entry per line. A refused field shows its message under it.
 */
export function LeadProfileEditor({
  form,
  errors,
  catalogue,
  onChange,
  disabled,
}: {
  form: LeadProfileForm;
  errors: ProfileErrors;
  catalogue: { code: string; name: string }[];
  onChange: (patch: Partial<LeadProfileForm>, field: string) => void;
  disabled?: boolean;
}) {
  const toggle = <T extends string>(list: T[], value: T) =>
    list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

  return (
    <div className="flex flex-col gap-5">
      <Group title="What you sell">
        <Field name="products" label="Products" error={errors.products}>
          {catalogue.length === 0 ? (
            <p className="text-mute text-sm">
              No products yet. Add them first, then pick them here.
            </p>
          ) : (
            <Toggles
              name="products"
              options={catalogue.map((p) => ({ value: p.code, label: p.name }))}
              picked={form.products}
              disabled={disabled}
              onToggle={(v) => onChange({ products: toggle(form.products, v) }, "products")}
            />
          )}
        </Field>
      </Group>
      <Group title="Who you sell to">
        <Field name="sectors" label="Sectors" error={errors.sectors}>
          <Toggles
            name="sectors"
            options={SECTORS.map((s) => ({ value: s, label: SECTOR_LABEL[s] }))}
            picked={form.sectors}
            disabled={disabled}
            onToggle={(v) => onChange({ sectors: toggle(form.sectors, v as Sector) }, "sectors")}
          />
        </Field>
        <Field name="sizeBands" label="Company size (staff)" error={errors.sizeBands}>
          <Toggles
            name="sizeBands"
            options={SIZE_BANDS.map((b) => ({ value: b, label: b }))}
            picked={form.sizeBands}
            disabled={disabled}
            onToggle={(v) =>
              onChange(
                { sizeBands: toggle(form.sizeBands, v as (typeof SIZE_BANDS)[number]) },
                "sizeBands",
              )
            }
          />
        </Field>
      </Group>
      {GROUPS.map((group) => (
        <Group key={group.title} title={group.title}>
          {group.title === "Leave out" && (
            <Field
              name="excludedSectors"
              label="Sectors you do not serve"
              error={errors.excludedSectors}
            >
              <Toggles
                name="excludedSectors"
                options={SECTORS.map((s) => ({ value: s, label: SECTOR_LABEL[s] }))}
                picked={form.excludedSectors}
                disabled={disabled}
                onToggle={(v) =>
                  onChange(
                    { excludedSectors: toggle(form.excludedSectors, v as Sector) },
                    "excludedSectors",
                  )
                }
              />
            </Field>
          )}
          <div className="grid gap-4 md:grid-cols-2">
            {group.lists.map((key) => {
              const meta = LIST_FIELDS[key];
              const error = errors[key];
              return (
                <label key={key} className="flex min-w-0 flex-col gap-1.5">
                  <span className="text-[13px] font-semibold">{meta.label}</span>
                  <textarea
                    name={key}
                    rows={3}
                    value={form.text[key]}
                    disabled={disabled}
                    placeholder={meta.placeholder}
                    aria-invalid={error ? true : undefined}
                    aria-describedby={`lp-${key}-hint`}
                    onChange={(e) =>
                      onChange({ text: { ...form.text, [key]: e.target.value } }, key)
                    }
                    className={cn(
                      "bg-soft focus:bg-card focus:border-ink placeholder:text-mute min-h-[84px] rounded-[18px] border-[1.5px] border-transparent px-4 py-2.5 text-[15px] outline-none",
                      error && "border-danger",
                    )}
                  />
                  <span
                    id={`lp-${key}-hint`}
                    className={cn("text-[12px]", error ? "text-danger font-medium" : "text-mute")}
                  >
                    {error ?? `One per line. ${meta.hint}`.trim()}
                  </span>
                </label>
              );
            })}
          </div>
        </Group>
      ))}
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="border-line flex min-w-0 flex-col gap-4 border-t pt-4">
      <legend className="pr-2 text-[15px] font-semibold">{title}</legend>
      {children}
    </fieldset>
  );
}

function Field({
  name,
  label,
  error,
  children,
}: {
  name: string;
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
  return (
    <div role="group" aria-labelledby={`lp-${name}-label`} className="flex flex-col gap-2">
      <span id={`lp-${name}-label`} className="text-[13px] font-semibold">
        {label}
      </span>
      {children}
      {error && (
        <span data-field-error={name} className="text-danger text-[12px] font-medium">
          {error}
        </span>
      )}
    </div>
  );
}

function Toggles({
  name,
  options,
  picked,
  disabled,
  onToggle,
}: {
  name: string;
  options: { value: string; label: string }[];
  picked: readonly string[];
  disabled?: boolean;
  onToggle: (value: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2" data-testid={`lp-${name}`}>
      {options.map((o) => {
        const on = picked.includes(o.value);
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            onClick={() => onToggle(o.value)}
            className={cn(
              "rounded-full border px-3.5 py-2 text-[13px] font-semibold transition-colors disabled:opacity-40",
              on ? "bg-ink text-shell border-ink" : "bg-soft border-line hover:bg-line",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
