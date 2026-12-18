import { useId } from "react";
import { ChevronDown, Info } from "lucide-react";

import { cn } from "@/lib/utils";

// The enquiry page's fields: the kit's pill field (docs/03-design/01-design-system.md "Forms",
// as PillField) with what this form needs besides: a hint shown while typing, a country prefix,
// a select, a text area with a count, chips for one choice and a two-way switch.

/** The line under a field: its error, else its help, and a count for a text area. */
function FieldNote({
  id,
  error,
  help,
  count,
}: {
  id: string;
  error?: string;
  help?: string;
  count?: string;
}) {
  const text = error ?? help;
  if (!text && !count) return null;
  return (
    <p
      id={id}
      className={cn(
        "flex items-center gap-1 pl-[18px] text-xs leading-[1.4]",
        error ? "text-danger" : "text-mute",
      )}
    >
      {error && <Info aria-hidden className="size-3.5 shrink-0" />}
      {text}
      {count && <span className="text-mute ml-auto pr-3.5 tabular-nums">{count}</span>}
    </p>
  );
}

const PILL =
  "bg-soft flex items-center gap-2 border-[1.5px] border-transparent px-[18px] transition-colors duration-150 focus-within:border-ink focus-within:bg-card";
const PILL_BAD = "border-danger bg-card focus-within:border-danger";
const LABEL =
  "text-mute pointer-events-none absolute top-[37px] left-5 max-w-[calc(100%-40px)] truncate text-[15px] font-medium transition-all duration-[180ms] ease-out";
/** The label up and out of the pill: on focus, with a value, or always (a prefix, a select). */
const LABEL_UP = "top-0 left-2 max-w-[calc(100%-16px)] text-[13px] font-semibold text-ink";
const LABEL_FLOATS =
  "peer-focus:top-0 peer-focus:left-2 peer-focus:text-[13px] peer-focus:font-semibold peer-focus:text-ink peer-[:not(:placeholder-shown)]:top-0 peer-[:not(:placeholder-shown)]:left-2 peer-[:not(:placeholder-shown)]:text-[13px] peer-[:not(:placeholder-shown)]:font-semibold peer-[:not(:placeholder-shown)]:text-ink";
const LABEL_BAD =
  "text-danger peer-focus:text-danger peer-[:not(:placeholder-shown)]:text-danger";
/** The hint ("e.g. Mutale Bwalya") shows only while the field is in use, under its label. */
const HINT = "placeholder:text-mute placeholder:opacity-0 focus:placeholder:opacity-80";

type Common = { label: string; error?: string; help?: string };

/** A text, email or phone field. `prefix` ("+260") sits in the pill before what is typed. */
export function Field({
  label,
  error,
  help,
  hint,
  prefix,
  className,
  id,
  ...input
}: Omit<React.ComponentProps<"input">, "placeholder" | "prefix"> &
  Common & { hint?: string; prefix?: string }) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const noteId = `${inputId}-note`;
  const up = Boolean(prefix);
  return (
    <div className={cn("relative flex min-w-0 flex-col gap-1.5 pt-[22px]", className)}>
      <div
        className={cn(
          PILL,
          "h-[50px] rounded-full",
          error && PILL_BAD,
          input.disabled && "opacity-50",
        )}
      >
        {prefix && (
          <span aria-hidden className="text-mute shrink-0 text-sm font-semibold">
            {prefix}
          </span>
        )}
        <input
          id={inputId}
          placeholder={hint || " "}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || help ? noteId : undefined}
          className={cn(
            "peer h-full min-w-0 flex-1 bg-transparent text-[15px] outline-none",
            HINT,
            up && "placeholder:opacity-80",
          )}
          {...input}
        />
        <label
          htmlFor={inputId}
          className={cn(LABEL, up ? LABEL_UP : LABEL_FLOATS, error && LABEL_BAD)}
        >
          {label}
        </label>
      </div>
      <FieldNote id={noteId} error={error} help={help} />
    </div>
  );
}

/** A text area with a count ("12 / 300"). */
export function AreaField({
  label,
  error,
  help,
  hint,
  className,
  id,
  maxLength,
  value,
  ...area
}: Omit<React.ComponentProps<"textarea">, "placeholder" | "value"> &
  Common & { hint?: string; maxLength: number; value: string }) {
  const autoId = useId();
  const areaId = id ?? autoId;
  const noteId = `${areaId}-note`;
  return (
    <div className={cn("relative flex min-w-0 flex-col gap-1.5 pt-[22px]", className)}>
      <div
        className={cn(PILL, "items-stretch rounded-[22px]", error && PILL_BAD, area.disabled && "opacity-50")}
      >
        <textarea
          id={areaId}
          placeholder={hint || " "}
          maxLength={maxLength}
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={noteId}
          className={cn(
            "peer min-h-[92px] min-w-0 flex-1 resize-y bg-transparent py-[13px] text-[15px] leading-[1.45] outline-none",
            HINT,
          )}
          {...area}
        />
        <label htmlFor={areaId} className={cn(LABEL, LABEL_FLOATS, error && LABEL_BAD)}>
          {label}
        </label>
      </div>
      <FieldNote
        id={noteId}
        error={error}
        help={help}
        count={`${value.length.toLocaleString("en-GB")} / ${maxLength.toLocaleString("en-GB")}`}
      />
    </div>
  );
}

/** A native select in a pill, with groups ("Primary": Grade 1 to 7). */
export function SelectField({
  label,
  error,
  help,
  hint,
  groups,
  className,
  id,
  value,
  ...select
}: Omit<React.ComponentProps<"select">, "value"> &
  Common & {
    hint: string;
    groups: readonly { label: string; options: readonly string[] }[];
    value: string;
  }) {
  const autoId = useId();
  const selectId = id ?? autoId;
  const noteId = `${selectId}-note`;
  return (
    <div className={cn("relative flex min-w-0 flex-col gap-1.5 pt-[22px]", className)}>
      <div
        className={cn(
          PILL,
          "h-[50px] rounded-full",
          error && PILL_BAD,
          select.disabled && "opacity-50",
        )}
      >
        <select
          id={selectId}
          value={value}
          aria-invalid={error ? true : undefined}
          aria-describedby={error || help ? noteId : undefined}
          className={cn(
            "h-full min-w-0 flex-1 cursor-pointer appearance-none bg-transparent pr-8 text-[15px] outline-none",
            !value && "text-mute",
          )}
          {...select}
        >
          <option value="">{hint}</option>
          {groups.map((g) => (
            <optgroup key={g.label} label={g.label} className="text-ink">
              {g.options.map((o) => (
                <option key={o} value={o} className="text-ink">
                  {o}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <ChevronDown aria-hidden className="text-mute pointer-events-none -ml-8 size-4 shrink-0" />
        <label htmlFor={selectId} className={cn(LABEL, LABEL_UP, error && "text-danger")}>
          {label}
        </label>
      </div>
      <FieldNote id={noteId} error={error} help={help} />
    </div>
  );
}

/** One choice from a few, as real radio buttons drawn as chips (ink when picked). */
export function Chips<T extends string>({
  name,
  legend,
  options,
  value,
  onChange,
  error,
  disabled,
}: {
  name: string;
  legend: string;
  options: readonly { value: T; label: string }[];
  value: T | null;
  onChange: (value: T) => void;
  error?: string;
  disabled?: boolean;
}) {
  const noteId = `${useId()}-note`;
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={error ? noteId : undefined}>
      <legend className="mb-2 ml-2 p-0 text-[13px] font-semibold">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className={cn(
              "bg-soft hover:bg-line relative inline-flex h-10 cursor-pointer items-center rounded-full px-4 text-sm font-semibold whitespace-nowrap transition-colors select-none",
              "has-[:checked]:bg-ink has-[:checked]:text-shell has-[:focus-visible]:outline-ink has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-[3px]",
              error && "shadow-[inset_0_0_0_1.5px_var(--danger)]",
              disabled && "cursor-not-allowed opacity-50",
            )}
          >
            <input
              type="radio"
              name={name}
              value={o.value}
              checked={value === o.value}
              disabled={disabled}
              onChange={() => onChange(o.value)}
              className="pointer-events-none absolute size-px opacity-0"
            />
            {o.label}
          </label>
        ))}
      </div>
      {error && (
        <p id={noteId} className="text-danger mt-2 flex items-center gap-1 pl-2 text-xs">
          <Info aria-hidden className="size-3.5 shrink-0" />
          {error}
        </p>
      )}
    </fieldset>
  );
}

/** Two ways to go, side by side: the picked one is ink. */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label: string;
  options: readonly { value: T; label: string; icon: React.ComponentType<{ className?: string }> }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="bg-soft flex gap-1 rounded-full p-1">
      {options.map(({ value: v, label: text, icon: Icon }) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          disabled={disabled}
          onClick={() => onChange(v)}
          className={cn(
            "inline-flex h-9 min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold transition-colors disabled:opacity-50",
            value === v ? "bg-ink text-shell" : "hover:bg-line",
          )}
        >
          <Icon aria-hidden className="size-4 shrink-0" />
          <span className="truncate">{text}</span>
        </button>
      ))}
    </div>
  );
}
