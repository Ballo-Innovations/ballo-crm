"use client";

import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";

import { cn } from "@/lib/utils";
import { MERGE_FIELDS } from "@/modules/templates/service";

const LABEL = new Map<string, string>(
  MERGE_FIELDS.map((f) => [f.key, f.key === "contact_first_name" ? "First name" : f.label]),
);
const TOKEN = /\{\{(\w+)\}\}/g;
type Names = ReadonlyMap<string, string>;

export type FieldEditorHandle = { insert: (key: string) => void; focus: () => void };

/**
 * A message box that shows personal fields as chips ("First name") instead of {{codes}}. The
 * value stays plain text with {{key}} placeholders, so everything that sends it is unchanged.
 * Chips are one unit: backspace removes the whole field.
 */
export const FieldEditor = forwardRef<
  FieldEditorHandle,
  {
    value: string;
    onChange: (v: string) => void;
    id?: string;
    "aria-labelledby"?: string;
    "aria-label"?: string;
    /** One line, as a subject: Enter does nothing and pasted lines join up. */
    singleLine?: boolean;
    maxLength?: number;
    "aria-describedby"?: string;
    className?: string;
    minRows?: number;
    /** The fields' names in the organisation's words; the general names when left out. */
    labels?: Readonly<Record<string, string>>;
  }
>(function FieldEditor(
  { value, onChange, className, minRows = 6, singleLine = false, maxLength, labels, ...aria },
  ref,
) {
  const el = useRef<HTMLDivElement>(null);
  const last = useRef<string | null>(null);
  const range = useRef<Range | null>(null);
  const names = useRef<Names>(LABEL);

  // The words change only when the organisation's do; redraw the chips then.
  useEffect(() => {
    const next = labels ? new Map(Object.entries(labels)) : LABEL;
    if (sameNames(names.current, next)) return;
    names.current = next;
    const node = el.current;
    if (node && last.current !== null) node.replaceChildren(...render(last.current, next));
  }, [labels]);

  // Draw from the value only when it changed from outside, so the caret stays put while typing.
  useEffect(() => {
    const node = el.current;
    if (!node || value === last.current) return;
    last.current = value;
    node.replaceChildren(...render(value, names.current));
  }, [value]);

  const emit = () => {
    const node = el.current;
    if (!node) return;
    let v = serialise(node);
    if (singleLine) v = v.replace(/\n/g, " ");
    if (maxLength && v.length > maxLength) {
      v = v.slice(0, maxLength);
      node.replaceChildren(...render(v, names.current));
    }
    last.current = v;
    onChange(v);
  };

  const remember = () => {
    const sel = window.getSelection();
    if (sel?.rangeCount && el.current?.contains(sel.anchorNode)) range.current = sel.getRangeAt(0);
  };

  useImperativeHandle(ref, () => ({
    focus: () => el.current?.focus(),
    insert: (key) => {
      const node = el.current;
      if (!node) return;
      const chip = chipFor(key, names.current);
      const r = range.current && node.contains(range.current.startContainer) ? range.current : null;
      if (r) {
        r.deleteContents();
        r.insertNode(chip);
      } else {
        node.append(chip);
      }
      const after = document.createRange();
      after.setStartAfter(chip);
      after.collapse(true);
      node.focus();
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(after);
      range.current = after;
      emit();
    },
  }));

  return (
    <div
      ref={el}
      role="textbox"
      aria-multiline={!singleLine}
      contentEditable
      suppressContentEditableWarning
      spellCheck
      {...aria}
      onInput={emit}
      onKeyUp={remember}
      onMouseUp={remember}
      onBlur={remember}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          if (!singleLine) document.execCommand("insertText", false, "\n");
        }
      }}
      onPaste={(e) => {
        e.preventDefault();
        const text = e.clipboardData.getData("text/plain");
        document.execCommand(
          "insertText",
          false,
          singleLine ? text.replace(/\s*\n\s*/g, " ") : text,
        );
      }}
      style={singleLine ? undefined : { minHeight: `${minRows * 1.75}em` }}
      className={cn(
        "bg-soft focus-visible:border-ink w-full rounded-2xl border-[1.5px] border-transparent px-3.5 py-2.5 text-sm leading-7 outline-none",
        singleLine ? "overflow-x-auto whitespace-nowrap" : "whitespace-pre-wrap",
        className,
      )}
    />
  );
});

function sameNames(a: Names, b: Names): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) if (b.get(k) !== v) return false;
  return true;
}

function chipFor(key: string, names: Names): HTMLSpanElement {
  const s = document.createElement("span");
  s.contentEditable = "false";
  s.dataset.key = key;
  s.textContent = names.get(key) ?? LABEL.get(key) ?? key;
  s.className =
    "bg-card border-line mx-0.5 inline-block rounded-full border px-2 align-baseline text-[13px] leading-[22px] font-semibold select-none";
  return s;
}

function render(value: string, names: Names): Node[] {
  const out: Node[] = [];
  let at = 0;
  for (const m of value.matchAll(TOKEN)) {
    if (m.index > at) out.push(document.createTextNode(value.slice(at, m.index)));
    out.push(chipFor(m[1]!, names));
    at = m.index + m[0].length;
  }
  if (at < value.length) out.push(document.createTextNode(value.slice(at)));
  return out;
}

function serialise(node: Node): string {
  let s = "";
  node.childNodes.forEach((c) => {
    if (c.nodeType === Node.TEXT_NODE) s += c.textContent ?? "";
    else if (c instanceof HTMLElement && c.dataset.key) s += `{{${c.dataset.key}}}`;
    else if (c instanceof HTMLBRElement) s += "\n";
    else if (c instanceof HTMLElement) {
      // A browser may wrap a new line in a div; read it as a line break and its text.
      if (c.tagName === "DIV" && s && !s.endsWith("\n")) s += "\n";
      s += serialise(c);
    }
  });
  return s;
}
