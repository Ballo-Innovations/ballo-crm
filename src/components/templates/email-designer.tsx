"use client";

import { useRef } from "react";
import {
  ArrowDown,
  ArrowUp,
  Columns2,
  Copy,
  Heading,
  Image as ImageIcon,
  Minus,
  MousePointerClick,
  MoveVertical,
  Plus,
  Share2,
  Trash2,
  Type,
  type LucideIcon,
} from "lucide-react";

import { FieldEditor, type FieldEditorHandle } from "@/app/(app)/messages/field-editor";
import { cn } from "@/lib/utils";
import { BLOCK_LABEL, DEFAULT_STYLE, FONTS, newId, type FontKey } from "@/modules/studio/service";
import {
  EMAIL_BLOCK_TYPES,
  newEmailBlock,
  type EmailBlock,
  type EmailBlockType,
  type EmailDesign,
  type FieldLabels,
} from "@/modules/templates/service";

const ICON: Record<EmailBlockType, LucideIcon> = {
  heading: Heading,
  text: Type,
  button: MousePointerClick,
  image: ImageIcon,
  columns: Columns2,
  divider: Minus,
  spacer: MoveVertical,
  social: Share2,
};

const MAX_BLOCKS = 40;
const MEETING_LINK = "{{meeting_link}}";

const inputClass =
  "bg-card focus-visible:border-ink h-11 w-full rounded-full border-[1.5px] border-transparent px-4 text-sm outline-none";
const smallLabel = "mb-1 ml-2 block text-xs font-semibold";

/**
 * The email designer (from Content studio): the email as blocks, each written in place, in the
 * order it is sent. Fields go in as word chips; the live preview beside the editor shows the
 * email in its colours. No raw HTML: what is stored is checked and written safely when sent.
 */
export function EmailDesigner({
  design,
  onChange,
  labels,
  onTarget,
  invalid,
}: {
  design: EmailDesign;
  onChange: (d: EmailDesign) => void;
  labels: FieldLabels;
  /** The text box Add a field writes into: the last one clicked. */
  onTarget: (h: FieldEditorHandle | null) => void;
  invalid?: boolean;
}) {
  const blocks = design.blocks;
  const setBlocks = (next: EmailBlock[]) => onChange({ ...design, blocks: next });
  const patch = (id: string, over: Partial<EmailBlock>) =>
    setBlocks(blocks.map((b) => (b.id === id ? { ...b, ...over } : b)));
  const move = (i: number, by: -1 | 1) => {
    const j = i + by;
    if (j < 0 || j >= blocks.length) return;
    const next = [...blocks];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setBlocks(next);
  };

  return (
    <div className="flex flex-col gap-3">
      <ol
        aria-label="Blocks of the email"
        className={cn("flex flex-col gap-2", invalid && "ring-danger rounded-2xl ring-[1.5px]")}
      >
        {blocks.map((b, i) => {
          const Icon = ICON[b.type];
          const label = BLOCK_LABEL[b.type];
          return (
            <li key={b.id} className="bg-soft rounded-2xl p-3">
              <div className="mb-2 flex items-center gap-2">
                <span className="bg-card grid size-7 shrink-0 place-items-center rounded-full">
                  <Icon aria-hidden className="size-3.5" />
                </span>
                <span className="text-sm font-semibold">{label}</span>
                <span className="flex-1" />
                <BlockTool
                  label={`Move ${label} up`}
                  icon={ArrowUp}
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                />
                <BlockTool
                  label={`Move ${label} down`}
                  icon={ArrowDown}
                  disabled={i === blocks.length - 1}
                  onClick={() => move(i, 1)}
                />
                <BlockTool
                  label={`Copy ${label}`}
                  icon={Copy}
                  disabled={blocks.length >= MAX_BLOCKS}
                  onClick={() =>
                    setBlocks([
                      ...blocks.slice(0, i + 1),
                      { ...b, id: newId() },
                      ...blocks.slice(i + 1),
                    ])
                  }
                />
                <BlockTool
                  label={`Remove ${label}`}
                  icon={Trash2}
                  disabled={blocks.length === 1}
                  onClick={() => setBlocks(blocks.filter((x) => x.id !== b.id))}
                />
              </div>
              <BlockFields
                block={b}
                onChange={(over) => patch(b.id, over)}
                labels={labels}
                onTarget={onTarget}
              />
            </li>
          );
        })}
      </ol>

      <div>
        <span className={smallLabel} id="add-block-label">
          Add a block
        </span>
        <div role="group" aria-labelledby="add-block-label" className="flex flex-wrap gap-1.5">
          {EMAIL_BLOCK_TYPES.map((type) => {
            const Icon = ICON[type];
            return (
              <button
                key={type}
                type="button"
                disabled={blocks.length >= MAX_BLOCKS}
                onClick={() => setBlocks([...blocks, newEmailBlock(type)])}
                className="bg-card inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold shadow-[inset_0_0_0_1px_var(--line)] hover:shadow-[inset_0_0_0_1.5px_var(--ink)] disabled:opacity-50"
              >
                <Plus aria-hidden className="size-3" />
                <Icon aria-hidden className="size-3.5" />
                {BLOCK_LABEL[type]}
              </button>
            );
          })}
        </div>
      </div>

      <StyleFields design={design} onChange={onChange} />
    </div>
  );
}

function BlockTool({
  label,
  icon: Icon,
  onClick,
  disabled,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="hover:bg-card grid size-8 place-items-center rounded-full transition-colors disabled:opacity-35"
    >
      <Icon aria-hidden className="size-3.5" />
    </button>
  );
}

/** A text box with field chips that tells the editor it is the one Add a field writes into. */
function FieldBox({
  value,
  onChange,
  labels,
  onTarget,
  label,
  singleLine,
  minRows = 3,
  maxLength,
}: {
  value: string;
  onChange: (v: string) => void;
  labels: FieldLabels;
  onTarget: (h: FieldEditorHandle | null) => void;
  label: string;
  singleLine?: boolean;
  minRows?: number;
  maxLength?: number;
}) {
  const ref = useRef<FieldEditorHandle>(null);
  return (
    <div onFocusCapture={() => onTarget(ref.current)}>
      <FieldEditor
        ref={ref}
        value={value}
        onChange={onChange}
        labels={labels}
        aria-label={label}
        singleLine={singleLine}
        minRows={minRows}
        maxLength={maxLength}
        className="bg-card"
      />
    </div>
  );
}

function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="bg-card flex rounded-full p-1">
      {options.map(([v, text]) => (
        <button
          key={String(v)}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
          className={cn(
            "h-7 flex-1 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap",
            value === v ? "bg-ink text-shell" : "hover:bg-soft",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

const ALIGN = [
  ["left", "Left"],
  ["center", "Centre"],
  ["right", "Right"],
] as const;

function BlockFields({
  block: b,
  onChange,
  labels,
  onTarget,
}: {
  block: EmailBlock;
  onChange: (over: Partial<EmailBlock>) => void;
  labels: FieldLabels;
  onTarget: (h: FieldEditorHandle | null) => void;
}) {
  const align = (
    <Segmented
      label={`${BLOCK_LABEL[b.type]} alignment`}
      value={b.align ?? "left"}
      options={ALIGN}
      onChange={(v) => onChange({ align: v })}
    />
  );
  switch (b.type) {
    case "heading":
      return (
        <div className="flex flex-col gap-2">
          <FieldBox
            label="Heading"
            singleLine
            value={b.text ?? ""}
            onChange={(text) => onChange({ text })}
            labels={labels}
            onTarget={onTarget}
            maxLength={2000}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <Segmented<1 | 2 | 3>
              label="Heading size"
              value={b.level ?? 1}
              options={[
                [1, "Large"],
                [2, "Medium"],
                [3, "Small"],
              ]}
              onChange={(level) => onChange({ level })}
            />
            {align}
          </div>
        </div>
      );
    case "text":
      return (
        <div className="flex flex-col gap-2">
          <FieldBox
            label="Text"
            value={b.text ?? ""}
            onChange={(text) => onChange({ text })}
            labels={labels}
            onTarget={onTarget}
            maxLength={2000}
          />
          <div className="sm:max-w-[50%]">{align}</div>
        </div>
      );
    case "button": {
      const toMeeting = b.href === MEETING_LINK;
      return (
        <div className="flex flex-col gap-2">
          <FieldBox
            label="Button words"
            singleLine
            value={b.text ?? ""}
            onChange={(text) => onChange({ text })}
            labels={labels}
            onTarget={onTarget}
            maxLength={120}
          />
          <div className="grid gap-2 sm:grid-cols-2">
            <label>
              <span className={smallLabel}>It opens</span>
              <select
                value={toMeeting ? "meeting" : "web"}
                onChange={(e) =>
                  onChange({ href: e.target.value === "meeting" ? MEETING_LINK : "https://" })
                }
                className={cn(inputClass, "cursor-pointer appearance-none")}
              >
                <option value="meeting">Their {labels.meeting_link.toLowerCase()}</option>
                <option value="web">A web address</option>
              </select>
            </label>
            {!toMeeting && (
              <label>
                <span className={smallLabel}>Web address</span>
                <input
                  value={b.href ?? ""}
                  onChange={(e) => onChange({ href: e.target.value })}
                  inputMode="url"
                  maxLength={500}
                  placeholder="https://"
                  className={inputClass}
                />
              </label>
            )}
          </div>
          <div className="grid items-end gap-2 sm:grid-cols-2">
            {align}
            <label className="flex items-center justify-between gap-2 pl-2">
              <span className="text-xs font-semibold">Button colour</span>
              <input
                type="color"
                value={b.color ?? DEFAULT_STYLE.accent}
                onChange={(e) => onChange({ color: e.target.value })}
                className="h-9 w-14 cursor-pointer rounded-full"
              />
            </label>
          </div>
        </div>
      );
    }
    case "image":
      return (
        <div className="flex flex-col gap-2">
          <label>
            <span className={smallLabel}>Image address</span>
            <input
              value={b.src ?? ""}
              onChange={(e) => onChange({ src: e.target.value })}
              inputMode="url"
              maxLength={500}
              placeholder="https://"
              className={inputClass}
            />
          </label>
          <label>
            <span className={smallLabel}>What it shows, for people who cannot see it</span>
            <input
              value={b.text ?? ""}
              onChange={(e) => onChange({ text: e.target.value })}
              maxLength={200}
              className={inputClass}
            />
          </label>
          <div className="sm:max-w-[50%]">{align}</div>
        </div>
      );
    case "columns":
      return (
        <div className="grid gap-2 sm:grid-cols-2">
          <FieldBox
            label="Left column"
            value={b.left ?? ""}
            onChange={(left) => onChange({ left })}
            labels={labels}
            onTarget={onTarget}
            maxLength={2000}
          />
          <FieldBox
            label="Right column"
            value={b.right ?? ""}
            onChange={(right) => onChange({ right })}
            labels={labels}
            onTarget={onTarget}
            maxLength={2000}
          />
        </div>
      );
    case "divider":
      return <p className="text-mute ml-2 text-xs">A thin line across the email.</p>;
    case "spacer":
      return (
        <label className="block">
          <span className={smallLabel}>Space: {b.height ?? 24} pixels</span>
          <input
            type="range"
            min={8}
            max={96}
            step={4}
            value={b.height ?? 24}
            onChange={(e) => onChange({ height: Number(e.target.value) })}
            className="accent-ink w-full"
          />
        </label>
      );
    case "social":
      return (
        <div className="flex flex-col gap-2">
          <label>
            <span className={smallLabel}>Networks, separated by commas</span>
            <input
              value={b.text ?? ""}
              onChange={(e) => onChange({ text: e.target.value })}
              maxLength={200}
              className={inputClass}
            />
          </label>
          <div className="sm:max-w-[50%]">{align}</div>
        </div>
      );
  }
}

const COLOURS = [
  ["backdrop", "Backdrop"],
  ["canvas", "Page"],
  ["text", "Text"],
  ["accent", "Buttons"],
] as const;

function StyleFields({
  design,
  onChange,
}: {
  design: EmailDesign;
  onChange: (d: EmailDesign) => void;
}) {
  const s = design.style;
  return (
    <fieldset className="border-line flex flex-col gap-2 border-t pt-3">
      <legend className="pr-2 text-sm font-semibold">Look</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {COLOURS.map(([key, label]) => (
          <label
            key={key}
            className="bg-soft flex items-center justify-between gap-2 rounded-full py-1 pr-1 pl-3"
          >
            <span className="text-xs font-semibold">{label}</span>
            <input
              type="color"
              value={s[key]}
              onChange={(e) => onChange({ ...design, style: { ...s, [key]: e.target.value } })}
              className="h-8 w-11 cursor-pointer rounded-full"
            />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-[200px] flex-1">
          <span className={smallLabel}>Font</span>
          <select
            value={s.font}
            onChange={(e) =>
              onChange({ ...design, style: { ...s, font: e.target.value as FontKey } })
            }
            className={cn(inputClass, "bg-soft cursor-pointer appearance-none")}
          >
            {(Object.keys(FONTS) as FontKey[]).map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => onChange({ ...design, style: { ...DEFAULT_STYLE } })}
          className="bg-soft hover:bg-line h-11 rounded-full px-4 text-sm font-semibold"
        >
          Reset the look
        </button>
      </div>
    </fieldset>
  );
}
