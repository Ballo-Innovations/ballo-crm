"use client";

// The sales kit's small parts (page review, 16 Dec 2026), shared by a deal's Sales kit tab and
// the Kit library: menus that become bottom sheets on a phone, copy, bullet lists, fields.

import { useEffect, useId, useRef } from "react";
import type { SalesAssetKind } from "@prisma/client";
import {
  BookOpen,
  Building2,
  FileText,
  Info,
  Layers,
  MoreHorizontal,
  Search,
  Tag,
  Trophy,
  X,
  type LucideIcon,
} from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useWord } from "@/components/industry/industry-provider";
import { useSectors } from "@/components/sectors/sectors-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { bulletLines } from "@/modules/saleskit/service";
import { sectorName } from "@/modules/sectors/service";
import type { SectorKey } from "@/modules/sectors/types";

/** Copies text and says so; a blocked clipboard says how to copy by hand instead. */
export function copyText(text: string, done: string) {
  const fail = () => notify.error("Couldn't copy. Select the text and copy it instead.");
  try {
    void navigator.clipboard.writeText(text).then(() => notify.success(done), fail);
  } catch {
    fail();
  }
}

/** Runs `onEscape` instead of closing the modal around it (a view inside a modal goes back). */
export function useEscape(active: boolean, onEscape: () => void) {
  const latest = useRef(onEscape);
  useEffect(() => {
    latest.current = onEscape;
  });
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // an open menu or dialog closes first
      if (document.querySelector("[data-slot$='-content'][data-state='open']")) return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active]);
}

/** Moves focus to an element by id once it is on screen (after a view swaps back). */
export function focusLater(id: string | null | undefined) {
  if (!id) return;
  requestAnimationFrame(() => document.getElementById(id)?.focus({ preventScroll: false }));
}

const MENU =
  "bg-card text-ink border-line w-72 rounded-3xl border p-2 shadow-[0_24px_60px_rgb(0_0_0/0.16)] ring-0";
const ITEM =
  "focus:bg-soft focus:text-ink flex w-full items-center gap-2.5 rounded-2xl px-3 py-2.5 text-sm font-medium";

/**
 * The kit's menus (design system, "Menus"): a card popover under its trigger; on a phone it
 * opens as a bottom sheet (`data-phone-sheet`, see globals.css). Esc closes it and returns
 * focus to the trigger.
 */
export function KitMenu({
  trigger,
  align = "end",
  wide = false,
  children,
}: {
  trigger: React.ReactNode;
  align?: "start" | "end";
  wide?: boolean;
  children: React.ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align={align}
        sideOffset={8}
        data-phone-sheet=""
        className={cn(MENU, wide && "w-80")}
      >
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function KitMenuItem({
  icon: Icon,
  hint,
  danger,
  onSelect,
  children,
}: {
  icon?: LucideIcon;
  hint?: string;
  danger?: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}) {
  return (
    <DropdownMenuItem
      variant={danger ? "destructive" : "default"}
      onSelect={onSelect}
      className={cn(ITEM, hint && "items-start")}
    >
      {Icon && <Icon aria-hidden className={cn("size-4 shrink-0", hint && "mt-0.5")} />}
      {hint ? (
        <span className="flex min-w-0 flex-col">
          <span>{children}</span>
          <span className="text-mute text-xs font-normal">{hint}</span>
        </span>
      ) : (
        children
      )}
    </DropdownMenuItem>
  );
}

export function KitMenuSeparator() {
  return <DropdownMenuSeparator className="bg-line mx-1 my-1.5" />;
}

/** A note inside a menu that is not an action ("Every battlecard is already here"). */
export function KitMenuNote({ children }: { children: React.ReactNode }) {
  return <p className="text-mute px-3 py-2 text-sm">{children}</p>;
}

/** A filter pill that opens a menu of choices; set, it turns black. */
export function KitPick({
  icon: Icon,
  label,
  allLabel,
  value,
  options,
  onChange,
}: {
  icon: LucideIcon;
  label: string;
  allLabel: string;
  value: string;
  options: { value: string; label: string; count?: number }[];
  onChange: (value: string) => void;
}) {
  const current = options.find((o) => o.value === value)?.label ?? allLabel;
  return (
    <KitMenu
      align="start"
      trigger={
        <button
          type="button"
          aria-label={`${label}: ${current}`}
          className={cn(
            "inline-flex h-10 max-w-[220px] shrink-0 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors",
            value ? "bg-ink text-shell" : "bg-soft hover:bg-line",
          )}
        >
          <Icon aria-hidden className="size-4 shrink-0" />
          <span className="truncate">{current}</span>
        </button>
      }
    >
      <div className="max-h-[min(60dvh,360px)] overflow-y-auto">
        <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
          {[{ value: "", label: allLabel }, ...options].map((o) => (
            <DropdownMenuRadioItem
              key={o.value || "all"}
              value={o.value}
              className={cn(ITEM, "pr-9 data-[state=checked]:font-semibold")}
            >
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              {o.count !== undefined && (
                <span className="text-mute text-xs tabular-nums">{o.count}</span>
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </div>
    </KitMenu>
  );
}

/** The ⋯ button that opens a row's menu (a menu trigger: it passes the menu's props on). */
export function MoreButton({
  label,
  onSoft = true,
  className,
  ...props
}: React.ComponentProps<"button"> & { label: string; onSoft?: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      title="More"
      className={cn(
        "relative z-[1] grid size-[34px] shrink-0 place-items-center rounded-full transition-colors",
        onSoft ? "hover:bg-card" : "hover:bg-soft",
        className,
      )}
      {...props}
    >
      <MoreHorizontal aria-hidden className="size-4" />
    </button>
  );
}

/** A small white pill button for actions inside a soft row (Copy answer, Send). */
export function CardButton({
  icon: Icon,
  className,
  children,
  ...props
}: React.ComponentProps<"button"> & { icon?: LucideIcon }) {
  return (
    <button
      type="button"
      className={cn(
        "bg-card relative z-[1] inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold whitespace-nowrap transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--ink)] disabled:cursor-not-allowed disabled:opacity-40",
        className,
      )}
      {...props}
    >
      {Icon && <Icon aria-hidden className="size-4" />}
      {children}
    </button>
  );
}

/** A count in a small pill next to a heading. */
export function Count({ n, className }: { n: number; className?: string }) {
  return (
    <span
      className={cn(
        "bg-soft text-ink rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums",
        className,
      )}
    >
      {n}
    </span>
  );
}

/** Points written one per line, as a list; "Nothing yet" when there are none. */
export function Bullets({ text, numbered = false }: { text: string; numbered?: boolean }) {
  const points = bulletLines(text);
  if (!points.length) return <p className="text-mute text-[13px]">Nothing yet</p>;
  const List = numbered ? "ol" : "ul";
  return (
    <List
      className={cn(
        "flex flex-col gap-0.5 pl-[18px] text-[13.5px] leading-snug",
        numbered ? "list-decimal" : "list-disc",
      )}
    >
      {points.map((p, i) => (
        <li key={i}>{p}</li>
      ))}
    </List>
  );
}

export function Label({ children }: { children: React.ReactNode }) {
  return <span className="text-mute mb-1 block text-xs font-semibold">{children}</span>;
}

const KIND_ICON: Record<SalesAssetKind, LucideIcon> = {
  CASE_STUDY: Trophy,
  DATASHEET: FileText,
  PRESENTATION: Layers,
  OTHER: BookOpen,
};

/** A material's kind as an icon in a circle (white inside a soft row). */
export function KindIcon({ kind, large = false }: { kind: SalesAssetKind; large?: boolean }) {
  const Icon = KIND_ICON[kind];
  return (
    <span
      aria-hidden
      className={cn(
        "grid shrink-0 place-items-center rounded-full",
        large ? "bg-soft size-12" : "bg-card size-10",
      )}
    >
      <Icon className="size-[18px]" />
    </span>
  );
}

/** Which deals an answer shows in: its product and sector, or every deal. */
export function ForPills({
  productName,
  sector,
}: {
  productName: string | null;
  sector: SectorKey | null;
}) {
  const w = useWord();
  const { names } = useSectors();
  if (!productName && !sector) {
    return (
      <span className="bg-card text-mute inline-flex h-7 items-center rounded-full px-3 text-xs font-medium">
        Every {w("deal", { lower: true })}
      </span>
    );
  }
  return (
    <>
      {productName && (
        <span className="bg-card inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium">
          <Tag aria-hidden className="size-3.5" />
          {productName}
        </span>
      )}
      {sector && (
        <span className="bg-card inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-medium">
          <Building2 aria-hidden className="size-3.5" />
          {sectorName(names, sector)}
        </span>
      )}
    </>
  );
}

/** A section with nothing in it yet: a soft row with what is missing and, maybe, a way to add. */
export function KitNone({
  icon: Icon,
  action,
  children,
}: {
  icon: LucideIcon;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="bg-soft text-mute flex flex-wrap items-center gap-2.5 rounded-2xl py-3 pr-3 pl-3.5 text-[13.5px]">
      <Icon aria-hidden className="text-ink size-4 shrink-0" />
      <span className="min-w-0 flex-[1_1_220px]">{children}</span>
      {action}
    </div>
  );
}

/** The kit's search pill, with a clear button once something is typed. */
export function KitSearch({
  value,
  onChange,
  placeholder,
  className,
  id,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  className?: string;
  id?: string;
}) {
  return (
    <label
      className={cn(
        "bg-soft focus-within:border-ink focus-within:bg-card flex h-10 min-w-0 items-center gap-2 rounded-full border-[1.5px] border-transparent pr-1.5 pl-3.5",
        className,
      )}
    >
      <Search aria-hidden className="text-mute size-4 shrink-0" />
      <input
        id={id}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        autoComplete="off"
        className="min-w-0 flex-1 bg-transparent text-sm outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label="Clear search"
          className="hover:bg-line grid size-7 shrink-0 place-items-center rounded-full"
        >
          <X aria-hidden className="size-3.5" />
        </button>
      )}
    </label>
  );
}

/** Segmented control (design system, "Tabs and segmented controls"), with optional counts. */
export function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: React.ReactNode; count?: number }[];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex shrink-0 gap-1.5">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={on}
            onClick={() => !on && onChange(o.value)}
            className={cn(
              "inline-flex h-9 items-center gap-1.5 rounded-full px-[13px] text-sm font-medium whitespace-nowrap transition-colors",
              on ? "bg-ink text-shell" : "bg-soft hover:bg-line",
            )}
          >
            {o.label}
            {o.count !== undefined && (
              <span
                className={cn(
                  "rounded-full px-1.5 text-xs font-semibold tabular-nums",
                  on ? "bg-shell/20" : "bg-card",
                )}
              >
                {o.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

const FIELD =
  "bg-soft focus:bg-card focus:border-ink w-full rounded-[18px] border-[1.5px] border-transparent px-4 text-[15px] font-normal outline-none";

function FieldNote({ id, error, hint }: { id: string; error?: string; hint?: React.ReactNode }) {
  if (!error && !hint) return null;
  return (
    <span
      id={id}
      className={cn(
        "flex items-center gap-1 pl-2 text-xs font-normal",
        error ? "text-danger" : "text-mute",
      )}
    >
      {error && <Info aria-hidden className="size-3.5 shrink-0" />}
      {error ?? hint}
    </span>
  );
}

/** A labelled text area with an optional character count, hint and error. */
export function KitArea({
  label,
  value,
  onChange,
  error,
  hint,
  rows = 3,
  max,
  count,
  autoFocus,
  placeholder,
  className,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: React.ReactNode;
  rows?: number;
  max?: number;
  /** A count to show in place of "12 / 300". */
  count?: string;
  autoFocus?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const id = useId();
  const note = `${id}-note`;
  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <label htmlFor={id} className="flex items-baseline gap-2 pl-2 text-[13px] font-semibold">
        <span className="flex-1">{label}</span>
        {(count ?? max) !== undefined && (
          <span className="text-mute text-xs font-normal tabular-nums">
            {count ?? `${value.length} / ${max}`}
          </span>
        )}
      </label>
      <textarea
        id={id}
        rows={rows}
        value={value}
        maxLength={max}
        autoFocus={autoFocus}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? note : undefined}
        className={cn(FIELD, "resize-y py-3 leading-relaxed", error && "border-danger")}
      />
      <FieldNote id={note} error={error} hint={hint} />
    </div>
  );
}

/** A labelled one-line input in the same style as KitArea. */
export function KitInput({
  label,
  value,
  onChange,
  error,
  hint,
  max,
  autoFocus,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: React.ReactNode;
  max?: number;
  autoFocus?: boolean;
  placeholder?: string;
}) {
  const id = useId();
  const note = `${id}-note`;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="flex items-baseline gap-2 pl-2 text-[13px] font-semibold">
        <span className="flex-1">{label}</span>
        {max !== undefined && (
          <span className="text-mute text-xs font-normal tabular-nums">
            {value.length} / {max}
          </span>
        )}
      </label>
      <input
        id={id}
        value={value}
        maxLength={max}
        autoFocus={autoFocus}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? note : undefined}
        className={cn(FIELD, "h-[50px]", error && "border-danger")}
      />
      <FieldNote id={note} error={error} hint={hint} />
    </div>
  );
}

/** A labelled select in the same style. */
export function KitSelect({
  label,
  value,
  onChange,
  error,
  hint,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  const id = useId();
  const note = `${id}-note`;
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="pl-2 text-[13px] font-semibold">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error || hint ? note : undefined}
        className={cn(FIELD, "h-[50px]", error && "border-danger")}
      >
        {children}
      </select>
      <FieldNote id={note} error={error} hint={hint} />
    </div>
  );
}

/** Pill toggles: one choice, or several (`multi`). */
export function KitToggles({
  label,
  options,
  value,
  onChange,
  multi = false,
  hint,
  error,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string[];
  onChange: (value: string[]) => void;
  multi?: boolean;
  hint?: React.ReactNode;
  error?: string;
}) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={`${id}-l`} className="flex flex-col gap-1.5">
      <span id={`${id}-l`} className={cn("pl-2 text-[13px] font-semibold", error && "text-danger")}>
        {label}
      </span>
      <div className="flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = value.includes(o.value);
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() =>
                onChange(
                  multi
                    ? on
                      ? value.filter((v) => v !== o.value)
                      : [...value, o.value]
                    : [o.value],
                )
              }
              className={cn(
                "rounded-full border-[1.5px] px-3 py-1.5 text-[13px] transition-colors",
                on ? "bg-ink text-shell border-ink" : "border-line hover:border-ink",
              )}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      <FieldNote id={`${id}-note`} error={error} hint={hint} />
    </div>
  );
}

/** A form's buttons at the foot of a kit view: Cancel on the left, the named action on the right. */
export function KitFormActions({ children }: { children: React.ReactNode }) {
  return (
    <div className="border-line mt-2 flex flex-wrap items-center justify-end gap-2.5 border-t pt-4">
      {children}
    </div>
  );
}
