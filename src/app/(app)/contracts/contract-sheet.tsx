"use client";

import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Plus, X } from "lucide-react";

import { cn } from "@/lib/utils";
import {
  blocksToMarkdown,
  fieldDef,
  markdownBlocks,
  splitFields,
  unresolvedFields,
  type DocBlock,
} from "@/modules/contracts/service";
import type { MergeValues } from "@/modules/contracts/types";

// The contract as a sheet of paper: read it, fill its blanks in place, or edit its wording.
// Used by the contract page, the new-contract flow and the template studio.

/** The paper itself. */
export function Sheet({
  className,
  children,
  ...rest
}: React.ComponentProps<"div"> & { children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "bg-card flex flex-col gap-2.5 rounded-md px-5 py-6 text-[15px] leading-[1.65] shadow-[0_1px_0_var(--line),0_14px_40px_rgb(20_20_18/0.08)] md:px-12 md:py-11",
        className,
      )}
      {...rest}
    >
      {children}
    </div>
  );
}

type TextKind = Exclude<DocBlock["kind"], "hr">;

const BLOCK_CLASS: Record<TextKind, string> = {
  h1: "text-[22px] leading-tight font-bold",
  h2: "pt-2 text-sm font-semibold",
  p: "",
  li: "relative pl-4 before:absolute before:left-0 before:content-['•']",
};

/** A text's blocks on the sheet; `inline` draws each line (plain, with blanks, with tokens). */
export function SheetBlocks({
  body,
  inline,
}: {
  body: string;
  inline: (text: string) => React.ReactNode;
}) {
  return (
    <>
      {markdownBlocks(body).map((b, i) =>
        b.kind === "hr" ? (
          <hr key={i} className="border-line my-1" />
        ) : b.kind === "h1" ? (
          <h2 key={i} className={BLOCK_CLASS.h1}>
            {inline(b.text)}
          </h2>
        ) : b.kind === "h2" ? (
          <h3 key={i} className={BLOCK_CLASS.h2}>
            {inline(b.text)}
          </h3>
        ) : (
          <p key={i} className={BLOCK_CLASS[b.kind]}>
            {inline(b.text)}
          </p>
        ),
      )}
    </>
  );
}

/** A filled text for reading; any `{{field}}` still in it is marked in red. */
export function readInline(text: string): React.ReactNode {
  return text.split(/(\{\{[^{}]*\}\})/g).map((part, i) =>
    unresolvedFields(part).length ? (
      <mark key={i} className="bg-danger/15 text-danger rounded px-1">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

/** A template line with each field as a pill carrying its label (studio preview of a version). */
export function tokenInline(text: string): React.ReactNode {
  return splitFields(text).map((seg, i) =>
    "text" in seg ? (
      seg.text
    ) : (
      <span key={i} className={TOKEN_PILL}>
        {fieldDef(seg.field).label}
      </span>
    ),
  );
}

// ---------- Blanks: the merge values, typed straight onto the sheet ----------

const BLANK =
  "border-ink bg-soft cursor-text rounded-t-md border-b-[1.5px] px-[7px] py-0.5 font-semibold outline-none [box-decoration-break:clone] [-webkit-box-decoration-break:clone] focus:bg-signal focus:text-signal-fg";
const BLANK_EMPTY = "border-danger bg-danger/10";
const BLANK_NEXT = "shadow-[0_0_0_3px_var(--signal)]";

type BlankProps = {
  name: string;
  value: string;
  /** How the value reads when it is not being typed (money as "K480,000"). */
  display?: string;
  error?: string;
  onChange: (value: string) => void;
};

function TextBlank({ name, value, display, error, onChange }: BlankProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [focused, setFocused] = useState(false);
  const def = fieldDef(name);
  const shown = focused ? value : display || value;

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || el.textContent === shown) return;
    el.textContent = shown;
    // The text was swapped under the caret (formatted to raw): put the caret at the end.
    if (document.activeElement === el) {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
  }, [shown]);

  return (
    <span
      ref={ref}
      role="textbox"
      tabIndex={0}
      aria-label={def.label}
      aria-invalid={error ? true : undefined}
      title={error}
      contentEditable="plaintext-only"
      suppressContentEditableWarning
      data-blank={name}
      data-empty={value.trim() ? undefined : "true"}
      data-ph={def.label}
      inputMode={def.kind === "money" || def.kind === "number" ? "decimal" : undefined}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
      }}
      onInput={(e) => {
        const el = e.currentTarget;
        const text = (el.textContent ?? "").replace(/[\r\n]+/g, " ");
        // An emptied blank can keep a stray <br>; clear it so the placeholder shows.
        if (!text.trim()) el.replaceChildren();
        onChange(text);
      }}
      className={cn(
        BLANK,
        "empty:before:text-danger empty:before:font-medium empty:before:content-[attr(data-ph)] focus:empty:before:text-current focus:empty:before:opacity-60",
        !value.trim() && BLANK_EMPTY,
        error && "border-danger text-danger",
      )}
    />
  );
}

function DateBlank({ name, value, error, onChange }: BlankProps) {
  const def = fieldDef(name);
  return (
    <input
      type="date"
      aria-label={def.label}
      aria-invalid={error ? true : undefined}
      title={error}
      data-blank={name}
      data-empty={value ? undefined : "true"}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={cn(
        BLANK,
        "inline-block h-[30px] align-baseline text-[15px] tabular-nums",
        !value && cn(BLANK_EMPTY, "text-danger"),
        error && "border-danger text-danger",
      )}
    />
  );
}

/**
 * The sheet with every merge value as a blank you type into. The same field used twice shows
 * the same value in both places.
 */
export function FillSheet({
  body,
  values,
  display,
  errors,
  onChange,
}: {
  body: string;
  values: MergeValues;
  display: MergeValues;
  errors: Record<string, string>;
  onChange: (name: string, value: string) => void;
}) {
  return (
    <SheetBlocks
      body={body}
      inline={(text) =>
        splitFields(text).map((seg, i) => {
          if ("text" in seg) return seg.text;
          const props: BlankProps = {
            name: seg.field,
            value: values[seg.field] ?? "",
            display: display[seg.field],
            error: (values[seg.field] ?? "").trim() ? errors[seg.field] : undefined,
            onChange: (v) => onChange(seg.field, v),
          };
          return fieldDef(seg.field).kind === "date" ? (
            <DateBlank key={i} {...props} />
          ) : (
            <TextBlank key={i} {...props} />
          );
        })
      }
    />
  );
}

/** Moves to the next empty blank inside `root`, after the focused one, and marks it. */
export function focusNextBlank(root: HTMLElement | null): boolean {
  if (!root) return false;
  const all = [...root.querySelectorAll<HTMLElement>('[data-blank][data-empty="true"]')];
  if (!all.length) return false;
  const at = all.indexOf(document.activeElement as HTMLElement);
  const el = all[(at + 1) % all.length]!;
  for (const x of root.querySelectorAll(`.${CSS.escape(BLANK_NEXT)}`)) {
    x.classList.remove(BLANK_NEXT);
  }
  el.classList.add(BLANK_NEXT);
  el.scrollIntoView({ block: "center", behavior: "smooth" });
  el.focus({ preventScroll: true });
  return true;
}

// ---------- Wording: the text itself, block by block, with fields as tokens ----------

/** A field in editable text: a solid pill (templates). */
export const TOKEN_PILL =
  "bg-ink text-shell rounded-full px-2.5 py-0.5 text-[0.86em] font-semibold whitespace-nowrap";
/** A field in editable text: its locked value (a draft's wording). */
export const TOKEN_VALUE =
  "bg-soft rounded-md px-[7px] py-0.5 font-semibold [box-decoration-break:clone]";

const ZWSP = "​";
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function tokenHtml(field: string, label: string, tokenClass: string) {
  // The zero-width space after a token gives the caret somewhere to land.
  return `<span data-field="${esc(field)}" contenteditable="false" class="${tokenClass}">${esc(label)}</span>${ZWSP}`;
}

function toHtml(text: string, label: (field: string) => string, tokenClass: string) {
  return splitFields(text)
    .map((seg) =>
      "text" in seg ? esc(seg.text) : tokenHtml(seg.field, label(seg.field), tokenClass),
    )
    .join("");
}

/** The block's DOM back to template text: tokens become `{{field}}` again. */
function serialise(node: Node): string {
  let out = "";
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) out += child.textContent ?? "";
    else if (child instanceof HTMLElement) {
      if (child.dataset.field) out += `{{${child.dataset.field}}}`;
      else if (child.tagName === "BR") out += " ";
      else out += serialise(child);
    }
  }
  return out.replaceAll(ZWSP, "").replace(/ /g, " ");
}

type EBlock = { id: string; kind: DocBlock["kind"]; text: string };

let blockSeq = 0;
const newId = () => `b${++blockSeq}`;

export type SheetEditorHandle = {
  /** Puts a field where the caret last was in the text; false when it was never in it. */
  insertField: (field: string) => boolean;
};

type EditableProps = {
  block: EBlock;
  label: (field: string) => string;
  tokenClass: string;
  focusOnMount: boolean;
  onText: (id: string, text: string) => void;
  onEnter: (id: string) => void;
  onRemove: (id: string, viaKey: boolean) => void;
};

const EditableBlock = memo(function EditableBlock({
  block,
  label,
  tokenClass,
  focusOnMount,
  onText,
  onEnter,
  onRemove,
}: EditableProps) {
  const ref = useRef<HTMLDivElement>(null);
  // The DOM owns the text while it is edited; React only writes it once, on mount.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.innerHTML = toHtml(block.text, label, tokenClass);
    if (focusOnMount) el.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (block.kind === "hr") {
    return (
      <div className="group relative py-1">
        <hr className="border-line" />
        <RemoveButton onClick={() => onRemove(block.id, false)} />
      </div>
    );
  }
  return (
    <div className="group relative">
      <div
        ref={ref}
        role="textbox"
        aria-multiline="false"
        aria-label={
          block.kind === "h1" ? "Title" : block.kind === "h2" ? "Clause heading" : "Clause text"
        }
        contentEditable="plaintext-only"
        suppressContentEditableWarning
        data-block={block.id}
        onInput={(e) => onText(block.id, serialise(e.currentTarget))}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onEnter(block.id);
          } else if (e.key === "Backspace" && !serialise(e.currentTarget).trim()) {
            e.preventDefault();
            onRemove(block.id, true);
          }
        }}
        className={cn(
          BLOCK_CLASS[block.kind],
          "empty:before:text-mute hover:bg-soft/55 focus:bg-card -mx-2 -my-[3px] cursor-text rounded-lg px-2 py-[3px] transition-[background-color,box-shadow] outline-none empty:before:content-['Write_here'] focus:shadow-[0_0_0_1.5px_var(--ink)]",
          block.kind === "li" && "pl-6 before:left-2",
        )}
      />
      <RemoveButton onClick={() => onRemove(block.id, false)} />
    </div>
  );
});

function RemoveButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Remove this part"
      onClick={onClick}
      className="bg-soft text-mute hover:bg-danger/10 hover:text-danger absolute top-0 -right-[17px] grid size-[22px] place-items-center rounded-full opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100 md:-right-9 md:size-[26px] [@media(hover:none)]:opacity-70"
    >
      <X className="size-3" aria-hidden />
    </button>
  );
}

/**
 * The text as blocks you type into, fields as tokens that move and delete as one piece. It
 * starts from `initialBody` and reports every change as template markdown; give it a new `key`
 * to load a different text.
 */
export function SheetEditor({
  initialBody,
  onChange,
  label = (f) => fieldDef(f).label,
  tokenClass = TOKEN_PILL,
  ref,
}: {
  initialBody: string;
  onChange: (body: string) => void;
  /** What a field's token says: its label (templates) or its value (a draft). */
  label?: (field: string) => string;
  tokenClass?: string;
  ref?: React.Ref<SheetEditorHandle>;
}) {
  const [blocks, setBlocks] = useState<EBlock[]>(() =>
    markdownBlocks(initialBody).map((b) => ({
      id: newId(),
      kind: b.kind,
      text: b.kind === "hr" ? "" : b.text,
    })),
  );
  const [focusId, setFocusId] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const lastRange = useRef<Range | null>(null);
  const live = useRef(blocks);
  const emit = useRef(onChange);
  const labelRef = useRef(label);
  useEffect(() => {
    emit.current = onChange;
    labelRef.current = label;
  });

  const commit = useCallback((next: EBlock[]) => {
    live.current = next;
    setBlocks(next);
    emit.current(
      blocksToMarkdown(
        next.map((b) => (b.kind === "hr" ? { kind: "hr" } : { kind: b.kind, text: b.text })),
      ),
    );
  }, []);

  // Remember where the caret was, so a field picked from the side panel lands there.
  useEffect(() => {
    const onSel = () => {
      const sel = document.getSelection();
      if (!sel?.rangeCount) return;
      const range = sel.getRangeAt(0);
      if (root.current?.contains(range.commonAncestorContainer)) {
        lastRange.current = range.cloneRange();
      }
    };
    document.addEventListener("selectionchange", onSel);
    return () => document.removeEventListener("selectionchange", onSel);
  }, []);

  const onText = useCallback(
    (id: string, text: string) =>
      commit(live.current.map((b) => (b.id === id ? { ...b, text } : b))),
    [commit],
  );
  const onEnter = useCallback(
    (id: string) => {
      const i = live.current.findIndex((b) => b.id === id);
      const fresh: EBlock = {
        id: newId(),
        kind: live.current[i]?.kind === "li" ? "li" : "p",
        text: "",
      };
      setFocusId(fresh.id);
      commit([...live.current.slice(0, i + 1), fresh, ...live.current.slice(i + 1)]);
    },
    [commit],
  );
  const onRemove = useCallback(
    (id: string, viaKey: boolean) => {
      if (live.current.length <= 1) return;
      const i = live.current.findIndex((b) => b.id === id);
      const prev = live.current[i - 1];
      commit(live.current.filter((b) => b.id !== id));
      lastRange.current = null;
      if (viaKey && prev) {
        requestAnimationFrame(() =>
          root.current?.querySelector<HTMLElement>(`[data-block="${prev.id}"]`)?.focus(),
        );
      }
    },
    [commit],
  );
  const stableLabel = useCallback((f: string) => labelRef.current(f), []);

  useImperativeHandle(
    ref,
    () => ({
      insertField(field: string) {
        const range = lastRange.current;
        const start = range?.startContainer;
        const host = start instanceof HTMLElement ? start : (start?.parentElement ?? null);
        const blockEl = host?.closest<HTMLElement>("[data-block]");
        if (!range || !blockEl || !root.current?.contains(blockEl)) return false;
        // Never inside another token.
        if (host?.closest("[data-field]")) range.setStartAfter(host.closest("[data-field]")!);
        const holder = document.createElement("div");
        holder.innerHTML = tokenHtml(field, labelRef.current(field), tokenClass);
        const token = holder.firstChild!;
        const space = holder.lastChild!;
        range.deleteContents();
        range.insertNode(space);
        range.insertNode(token);
        range.setStartAfter(space);
        range.collapse(true);
        blockEl.focus();
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        onText(blockEl.dataset.block!, serialise(blockEl));
        return true;
      },
    }),
    [onText, tokenClass],
  );

  function addClause() {
    const heading: EBlock = { id: newId(), kind: "h2", text: "" };
    setFocusId(heading.id);
    commit([...live.current, heading, { id: newId(), kind: "p", text: "" }]);
  }

  return (
    <div ref={root} className="flex flex-col gap-2.5">
      {blocks.map((b) => (
        <EditableBlock
          key={b.id}
          block={b}
          label={stableLabel}
          tokenClass={tokenClass}
          focusOnMount={focusId === b.id}
          onText={onText}
          onEnter={onEnter}
          onRemove={onRemove}
        />
      ))}
      <button
        type="button"
        onClick={addClause}
        className="text-mute hover:bg-soft hover:text-ink border-bar2 mt-3 flex h-10 items-center justify-center gap-1.5 rounded-full border-[1.5px] border-dashed text-[13px] font-semibold"
      >
        <Plus className="size-3.5" aria-hidden /> Add clause
      </button>
    </div>
  );
}
