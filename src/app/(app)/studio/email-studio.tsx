"use client";

import { useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Code2,
  Columns2,
  Copy,
  Download,
  Heading,
  History,
  Image as ImageIcon,
  Minus,
  MousePointerClick,
  MoveVertical,
  Pencil,
  Plus,
  Redo2,
  Search,
  Share2,
  Trash2,
  Type,
  Undo2,
  type LucideIcon,
} from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { EmptyState, GhostRows, NoResults } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import {
  BLOCK_LABEL,
  DEFAULT_STYLE,
  FONTS,
  SAMPLE_CONTACT,
  TOKENS,
  blockHtml,
  emailHtml,
  newBlock,
  newId,
  type Block,
  type BlockType,
  type EmailStyle,
  type FontKey,
} from "@/modules/studio/service";

import { EMAIL_SAMPLES, emailFromSample, type EmailTemplate } from "./samples";
import { areaClass, fieldClass, labelClass, uid, useStored, when } from "./store";

const PALETTE: [BlockType, LucideIcon][] = [
  ["heading", Heading],
  ["text", Type],
  ["button", MousePointerClick],
  ["image", ImageIcon],
  ["columns", Columns2],
  ["divider", Minus],
  ["spacer", MoveVertical],
  ["social", Share2],
  ["html", Code2],
];

/** Email templates: a searchable library, then a block designer with preview, HTML and JSON. */
export function EmailStudio() {
  const [templates, setTemplates, ready] = useStored<EmailTemplate[]>("emails", []);
  const [openId, setOpenId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [q, setQ] = useState("");
  const [deleting, setDeleting] = useState<EmailTemplate | null>(null);

  const open = templates.find((t) => t.id === openId) ?? null;
  const shown = templates.filter((t) => t.name.toLowerCase().includes(q.trim().toLowerCase()));

  function create(index: number) {
    const t: EmailTemplate = {
      ...emailFromSample(index),
      id: uid("e"),
      updatedAt: new Date().toISOString(),
    };
    setTemplates((all) => [t, ...all]);
    setPicking(false);
    setOpenId(t.id);
  }
  function save(next: EmailTemplate) {
    setTemplates((all) => all.map((t) => (t.id === next.id ? next : t)));
  }

  if (open) {
    return (
      <EmailEditor key={open.id} template={open} onSave={save} onBack={() => setOpenId(null)} />
    );
  }

  return (
    <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
      {picking ? (
        <SamplePicker onPick={create} onCancel={() => setPicking(false)} />
      ) : !ready ? (
        <GhostRows count={4} />
      ) : templates.length === 0 ? (
        <EmptyState
          title="No email templates yet"
          text="Start from a sample like Welcome or Newsletter, or a blank page."
          actions={
            <AppButton variant="hero" icon={Plus} onClick={() => setPicking(true)}>
              New email template
            </AppButton>
          }
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-0 flex-[1_1_260px]">
              <span className="sr-only">Search templates</span>
              <Search className="text-mute pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search templates"
                className={cn(fieldClass, "pl-10")}
              />
            </label>
            <AppButton variant="hero" icon={Plus} onClick={() => setPicking(true)}>
              New email template
            </AppButton>
          </div>
          {shown.length === 0 ? (
            <NoResults
              title={`No template matches "${q}"`}
              text="Check the spelling or clear the search."
              onClear={() => setQ("")}
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {shown.map((t) => (
                <li
                  key={t.id}
                  className="bg-soft flex flex-wrap items-center gap-3 rounded-[20px] px-4 py-3"
                >
                  <button
                    type="button"
                    onClick={() => setOpenId(t.id)}
                    className="min-w-0 flex-1 text-left"
                  >
                    <span className="block truncate font-semibold">{t.name}</span>
                    <span className="text-mute block truncate text-xs">
                      {t.blocks.length} blocks · edited {when(t.updatedAt)}
                    </span>
                  </button>
                  <div className="flex gap-1">
                    <AppButton
                      size="sm"
                      variant="ghost"
                      icon={Pencil}
                      onClick={() => setOpenId(t.id)}
                    >
                      Edit
                    </AppButton>
                    <AppButton
                      size="sm"
                      variant="ghost"
                      icon={Copy}
                      onClick={() => {
                        const copy = {
                          ...t,
                          id: uid("e"),
                          name: `${t.name} (copy)`,
                          updatedAt: new Date().toISOString(),
                          versions: [],
                        };
                        setTemplates((all) => [copy, ...all]);
                        notify.success(`Duplicated ${t.name}`);
                      }}
                    >
                      Duplicate
                    </AppButton>
                    <AppButton
                      size="sm"
                      variant="ghost"
                      icon={Trash2}
                      aria-label={`Delete ${t.name}`}
                      onClick={() => setDeleting(t)}
                    >
                      <span className="sr-only md:not-sr-only">Delete</span>
                    </AppButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <ConfirmDialog
        open={!!deleting}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={`Delete ${deleting?.name ?? "this template"}?`}
        description="It is removed from this browser. This can't be undone."
        actionLabel="Delete"
        destructive
        onConfirm={() => {
          setTemplates((all) => all.filter((t) => t.id !== deleting?.id));
          notify.success("Template deleted");
          setDeleting(null);
        }}
      />
    </section>
  );
}

function SamplePicker({ onPick, onCancel }: { onPick: (i: number) => void; onCancel: () => void }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <AppButton size="sm" variant="ghost" icon={ArrowLeft} onClick={onCancel}>
          Back
        </AppButton>
        <h2 className="text-lg font-semibold">Pick a starting point</h2>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {EMAIL_SAMPLES.map((s, i) => (
          <button
            key={s.name}
            type="button"
            onClick={() => onPick(i)}
            className="bg-soft hover:border-ink flex items-start gap-3 rounded-[20px] border-[1.5px] border-transparent p-4 text-left transition-colors"
          >
            <span
              className="bg-card grid size-11 shrink-0 place-items-center rounded-full text-xl"
              aria-hidden
            >
              {s.emoji}
            </span>
            <span className="min-w-0">
              <span className="block font-semibold">{s.name}</span>
              <span className="text-mute block text-sm">{s.description}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

type Mode = "edit" | "preview" | "html" | "json";
type Snapshot = { blocks: Block[]; style: EmailStyle };

function EmailEditor({
  template,
  onSave,
  onBack,
}: {
  template: EmailTemplate;
  onSave: (t: EmailTemplate) => void;
  onBack: () => void;
}) {
  const [name, setName] = useState(template.name);
  const [state, setState] = useState<Snapshot>({
    blocks: template.blocks,
    style: template.style ?? DEFAULT_STYLE,
  });
  const [past, setPast] = useState<Snapshot[]>([]);
  const [future, setFuture] = useState<Snapshot[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("edit");
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  const [panel, setPanel] = useState<"blocks" | "styles" | "history">("blocks");
  const [json, setJson] = useState("");
  const [dirty, setDirty] = useState(false);

  const { blocks, style } = state;
  const sel = blocks.find((b) => b.id === selected) ?? null;

  function change(next: Snapshot) {
    setPast((p) => [...p.slice(-49), state]);
    setFuture([]);
    setState(next);
    setDirty(true);
  }
  const setBlocks = (fn: (b: Block[]) => Block[]) => change({ ...state, blocks: fn(blocks) });
  const patch = (id: string, over: Partial<Block>) =>
    setBlocks((all) => all.map((b) => (b.id === id ? { ...b, ...over } : b)));
  function undo() {
    const prev = past.at(-1);
    if (!prev) return;
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [state, ...f]);
    setState(prev);
    setDirty(true);
  }
  function redo() {
    const next = future[0];
    if (!next) return;
    setFuture((f) => f.slice(1));
    setPast((p) => [...p, state]);
    setState(next);
    setDirty(true);
  }
  function add(type: BlockType) {
    const blk = newBlock(type);
    const at = sel ? blocks.findIndex((b) => b.id === sel.id) + 1 : blocks.length;
    setBlocks((all) => [...all.slice(0, at), blk, ...all.slice(at)]);
    setSelected(blk.id);
  }
  function move(id: string, by: -1 | 1) {
    setBlocks((all) => {
      const i = all.findIndex((b) => b.id === id);
      const j = i + by;
      if (j < 0 || j >= all.length) return all;
      const copy = [...all];
      [copy[i], copy[j]] = [copy[j]!, copy[i]!];
      return copy;
    });
  }
  function save() {
    const at = new Date().toISOString();
    const trimmed = name.trim() || "Untitled email";
    onSave({
      ...template,
      name: trimmed,
      blocks,
      style,
      updatedAt: at,
      versions: [{ at, blocks, style }, ...(template.versions ?? [])].slice(0, 10),
    });
    setName(trimmed);
    setDirty(false);
    notify.success(`Saved ${trimmed}`);
  }

  const html = useMemo(() => emailHtml(blocks, style), [blocks, style]);
  const previewHtml = useMemo(() => emailHtml(blocks, style, SAMPLE_CONTACT), [blocks, style]);

  return (
    <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
      <div className="flex flex-wrap items-center gap-2">
        <AppButton
          size="sm"
          variant="ghost"
          icon={ArrowLeft}
          onClick={() => {
            if (dirty && !window.confirm("Leave without saving your changes?")) return;
            onBack();
          }}
        >
          Templates
        </AppButton>
        <label className="min-w-0 flex-[1_1_220px]">
          <span className="sr-only">Template name</span>
          <input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setDirty(true);
            }}
            className={cn(fieldClass, "font-semibold")}
          />
        </label>
        <div className="flex items-center gap-1">
          <AppButton
            size="sm"
            variant="ghost"
            icon={Undo2}
            aria-label="Undo"
            disabled={!past.length}
            onClick={undo}
          />
          <AppButton
            size="sm"
            variant="ghost"
            icon={Redo2}
            aria-label="Redo"
            disabled={!future.length}
            onClick={redo}
          />
          <AppButton size="sm" variant="primary" onClick={save} disabled={!dirty}>
            {dirty ? "Save" : "Saved"}
          </AppButton>
        </div>
      </div>

      <div
        role="tablist"
        aria-label="View"
        className="bg-soft flex gap-1 self-start rounded-full p-1"
      >
        {(["edit", "preview", "html", "json"] as Mode[]).map((m) => (
          <button
            key={m}
            role="tab"
            type="button"
            aria-selected={mode === m}
            onClick={() => {
              if (m === "json") setJson(JSON.stringify({ name, style, blocks }, null, 2));
              setMode(m);
            }}
            className={cn(
              "rounded-full px-4 py-1.5 text-sm font-semibold",
              mode === m ? "bg-card shadow-sm" : "hover:bg-card/60",
            )}
          >
            {m === "html" ? "HTML" : m === "json" ? "JSON" : m[0]!.toUpperCase() + m.slice(1)}
          </button>
        ))}
      </div>

      {mode === "edit" && (
        <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)_280px]">
          <aside className="flex flex-col gap-3">
            <div className="bg-soft flex gap-1 rounded-full p-1">
              {(["blocks", "styles", "history"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPanel(p)}
                  aria-pressed={panel === p}
                  className={cn(
                    "flex-1 rounded-full py-1.5 text-xs font-semibold capitalize",
                    panel === p ? "bg-card shadow-sm" : "",
                  )}
                >
                  {p}
                </button>
              ))}
            </div>
            {panel === "blocks" && (
              <div className="grid grid-cols-3 gap-2 lg:grid-cols-2">
                {PALETTE.map(([type, Icon]) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => add(type)}
                    className="bg-soft hover:border-ink flex flex-col items-center gap-1 rounded-[16px] border-[1.5px] border-transparent py-3 text-xs font-semibold"
                  >
                    <Icon className="size-4" />
                    {BLOCK_LABEL[type]}
                  </button>
                ))}
              </div>
            )}
            {panel === "styles" && (
              <StylePanel style={style} onChange={(s) => change({ ...state, style: s })} />
            )}
            {panel === "history" && (
              <div className="flex flex-col gap-2 text-sm">
                {(template.versions ?? []).length === 0 ? (
                  <p className="text-mute">Each save keeps a version here, up to ten.</p>
                ) : (
                  template.versions.map((v, i) => (
                    <button
                      key={v.at}
                      type="button"
                      onClick={() => {
                        change({ blocks: v.blocks, style: v.style });
                        notify.info(`Restored the version from ${when(v.at)}. Save to keep it.`);
                      }}
                      className="bg-soft hover:bg-line flex items-center gap-2 rounded-full px-3 py-2 text-left"
                    >
                      <History className="size-4 shrink-0" />
                      <span className="truncate">
                        {i === 0 ? "Last save" : `Version ${template.versions.length - i}`} ·{" "}
                        {when(v.at)}
                      </span>
                    </button>
                  ))
                )}
              </div>
            )}
          </aside>

          <div className="rounded-[20px] p-3 md:p-6" style={{ background: style.backdrop }}>
            <div
              className="mx-auto max-w-[600px] rounded-[16px] px-5 py-6 md:px-7"
              style={{ background: style.canvas, fontFamily: FONTS[style.font] }}
            >
              {blocks.length === 0 ? (
                <p className="py-16 text-center text-sm text-black/50">
                  Add a block from the left to start.
                </p>
              ) : (
                blocks.map((b, i) => (
                  <div
                    key={b.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`${BLOCK_LABEL[b.type]} block`}
                    aria-pressed={selected === b.id}
                    onClick={() => setSelected(b.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelected(b.id);
                      }
                    }}
                    className={cn(
                      "group relative -mx-2 cursor-pointer rounded-[10px] px-2 outline-offset-2",
                      selected === b.id
                        ? "outline-2 outline-[#7fae2a]"
                        : "hover:outline hover:outline-1 hover:outline-black/20",
                    )}
                  >
                    {/* The block as it will be sent; it is the user's own content in their own browser. */}
                    <div dangerouslySetInnerHTML={{ __html: blockHtml(b, style) }} />
                    {selected === b.id && (
                      <div className="absolute -top-4 right-1 z-10 flex gap-0.5 rounded-full bg-[#111] p-0.5 text-white shadow">
                        <ToolButton
                          label="Move up"
                          icon={ArrowUp}
                          disabled={i === 0}
                          onClick={() => move(b.id, -1)}
                        />
                        <ToolButton
                          label="Move down"
                          icon={ArrowDown}
                          disabled={i === blocks.length - 1}
                          onClick={() => move(b.id, 1)}
                        />
                        <ToolButton
                          label="Duplicate"
                          icon={Copy}
                          onClick={() => {
                            const copy = { ...b, id: newId() };
                            setBlocks((all) => [...all.slice(0, i + 1), copy, ...all.slice(i + 1)]);
                            setSelected(copy.id);
                          }}
                        />
                        <ToolButton
                          label="Delete"
                          icon={Trash2}
                          onClick={() => {
                            setBlocks((all) => all.filter((x) => x.id !== b.id));
                            setSelected(null);
                          }}
                        />
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          <aside className="bg-soft flex flex-col gap-3 rounded-[20px] p-4">
            {sel ? (
              <Inspector block={sel} onChange={(over) => patch(sel.id, over)} />
            ) : (
              <>
                <p className="font-semibold">Nothing selected</p>
                <p className="text-mute text-sm">
                  Click a block to change its words, link or alignment.
                </p>
                <p className="text-mute text-sm">
                  Personalise with tags like <code>@name</code> or <code>@company</code>. The
                  preview fills them for a sample contact.
                </p>
              </>
            )}
          </aside>
        </div>
      )}

      {mode === "preview" && (
        <div className="flex flex-col gap-3">
          <div className="bg-soft flex gap-1 self-start rounded-full p-1">
            {(["desktop", "mobile"] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={device === d}
                onClick={() => setDevice(d)}
                className={cn(
                  "rounded-full px-4 py-1.5 text-sm font-semibold capitalize",
                  device === d ? "bg-card shadow-sm" : "",
                )}
              >
                {d}
              </button>
            ))}
          </div>
          <p className="text-mute text-sm">
            Shown to {SAMPLE_CONTACT.name} {SAMPLE_CONTACT.lastName} at {SAMPLE_CONTACT.company}.
          </p>
          <div
            className={cn(
              "mx-auto w-full",
              device === "mobile" ? "max-w-[390px] rounded-[38px] bg-[#111] p-2.5" : "",
            )}
          >
            <iframe
              title="Email preview"
              sandbox=""
              srcDoc={previewHtml}
              className={cn(
                "w-full bg-white",
                device === "mobile"
                  ? "h-[700px] rounded-[30px]"
                  : "h-[720px] rounded-[20px] border",
              )}
            />
          </div>
        </div>
      )}

      {mode === "html" && (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap gap-2">
            <AppButton
              size="sm"
              variant="secondary"
              icon={Copy}
              onClick={() =>
                navigator.clipboard.writeText(html).then(
                  () => notify.success("HTML copied"),
                  () => notify.error("Couldn't copy. Select the text instead."),
                )
              }
            >
              Copy HTML
            </AppButton>
            <AppButton
              size="sm"
              variant="secondary"
              icon={Download}
              onClick={() => download(`${slug(name)}.html`, html, "text/html")}
            >
              Download .html
            </AppButton>
          </div>
          <textarea
            readOnly
            value={html}
            aria-label="Email HTML"
            className={cn(areaClass, "h-[480px] font-mono text-xs")}
          />
        </div>
      )}

      {mode === "json" && (
        <div className="flex flex-col gap-3">
          <p className="text-mute text-sm">
            The template as data. Paste a template here and press Import to load it.
          </p>
          <textarea
            value={json}
            onChange={(e) => setJson(e.target.value)}
            aria-label="Template JSON"
            className={cn(areaClass, "h-[420px] font-mono text-xs")}
          />
          <div className="flex flex-wrap gap-2">
            <AppButton
              size="sm"
              variant="primary"
              onClick={() => {
                const parsed = parseTemplateJson(json);
                if (!parsed) {
                  notify.error("That isn't a template. Check the JSON and try again.");
                  return;
                }
                change(parsed);
                if (parsed.name) setName(parsed.name);
                setMode("edit");
                notify.success("Template imported. Save to keep it.");
              }}
            >
              Import
            </AppButton>
            <AppButton
              size="sm"
              variant="secondary"
              icon={Download}
              onClick={() => download(`${slug(name)}.json`, json, "application/json")}
            >
              Download .json
            </AppButton>
          </div>
        </div>
      )}
    </section>
  );
}

function ToolButton({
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
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      className="grid size-7 place-items-center rounded-full hover:bg-white/15 disabled:opacity-35"
    >
      <Icon className="size-3.5" />
    </button>
  );
}

function Inspector({
  block,
  onChange,
}: {
  block: Block;
  onChange: (over: Partial<Block>) => void;
}) {
  const withText = ["heading", "text", "button", "social", "html", "image"].includes(block.type);
  return (
    <div className="flex flex-col gap-3">
      <p className="font-semibold">{BLOCK_LABEL[block.type]}</p>
      {withText && (
        <label>
          <span className={labelClass}>
            {block.type === "image"
              ? "Alt text"
              : block.type === "social"
                ? "Networks (comma separated)"
                : block.type === "html"
                  ? "HTML"
                  : "Text"}
          </span>
          {block.type === "text" || block.type === "html" ? (
            <textarea
              rows={5}
              value={block.text ?? ""}
              onChange={(e) => onChange({ text: e.target.value })}
              className={cn(areaClass, block.type === "html" && "font-mono text-xs")}
            />
          ) : (
            <input
              value={block.text ?? ""}
              onChange={(e) => onChange({ text: e.target.value })}
              className={fieldClass}
            />
          )}
        </label>
      )}
      {block.type === "columns" && (
        <>
          <label>
            <span className={labelClass}>Left column</span>
            <textarea
              rows={3}
              value={block.left ?? ""}
              onChange={(e) => onChange({ left: e.target.value })}
              className={areaClass}
            />
          </label>
          <label>
            <span className={labelClass}>Right column</span>
            <textarea
              rows={3}
              value={block.right ?? ""}
              onChange={(e) => onChange({ right: e.target.value })}
              className={areaClass}
            />
          </label>
        </>
      )}
      {block.type === "button" && (
        <>
          <label>
            <span className={labelClass}>Link</span>
            <input
              value={block.href ?? ""}
              onChange={(e) => onChange({ href: e.target.value })}
              className={fieldClass}
              inputMode="url"
            />
          </label>
          <label className="flex items-center justify-between gap-2">
            <span className="text-[13px] font-semibold">Button colour</span>
            <input
              type="color"
              value={block.color ?? "#111111"}
              onChange={(e) => onChange({ color: e.target.value })}
              className="h-9 w-14 cursor-pointer rounded-full"
            />
          </label>
        </>
      )}
      {block.type === "image" && (
        <label>
          <span className={labelClass}>Image address</span>
          <input
            value={block.src ?? ""}
            onChange={(e) => onChange({ src: e.target.value })}
            placeholder="https://..."
            className={fieldClass}
            inputMode="url"
          />
        </label>
      )}
      {block.type === "heading" && (
        <Segmented
          label="Size"
          value={String(block.level ?? 1)}
          options={[
            ["1", "Large"],
            ["2", "Medium"],
            ["3", "Small"],
          ]}
          onChange={(v) => onChange({ level: Number(v) as 1 | 2 | 3 })}
        />
      )}
      {block.type === "spacer" && (
        <label>
          <span className={labelClass}>Height: {block.height ?? 24}px</span>
          <input
            type="range"
            min={8}
            max={96}
            step={4}
            value={block.height ?? 24}
            onChange={(e) => onChange({ height: Number(e.target.value) })}
            className="w-full accent-black"
          />
        </label>
      )}
      {["heading", "text", "button", "image", "social"].includes(block.type) && (
        <Segmented
          label="Align"
          value={block.align ?? "left"}
          options={[
            ["left", "Left"],
            ["center", "Centre"],
            ["right", "Right"],
          ]}
          onChange={(v) => onChange({ align: v as Block["align"] })}
        />
      )}
      {withText && block.type !== "html" && (
        <div>
          <span className={labelClass}>Insert a tag</span>
          <div className="flex flex-wrap gap-1">
            {TOKENS.filter((t) => t.group === "Contact" || t.key === "city").map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => onChange({ text: `${block.text ?? ""} @${t.key}`.trim() })}
                className="bg-card hover:bg-line rounded-full px-2.5 py-1 text-xs"
              >
                @{t.key}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Segmented({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <span className={labelClass}>{label}</span>
      <div className="bg-card flex gap-1 rounded-full p-1">
        {options.map(([v, l]) => (
          <button
            key={v}
            type="button"
            aria-pressed={value === v}
            onClick={() => onChange(v)}
            className={cn(
              "flex-1 rounded-full py-1.5 text-xs font-semibold",
              value === v ? "bg-ink text-shell" : "hover:bg-soft",
            )}
          >
            {l}
          </button>
        ))}
      </div>
    </div>
  );
}

function StylePanel({ style, onChange }: { style: EmailStyle; onChange: (s: EmailStyle) => void }) {
  const colours: [keyof EmailStyle, string][] = [
    ["backdrop", "Backdrop"],
    ["canvas", "Canvas"],
    ["text", "Text"],
    ["accent", "Buttons"],
  ];
  return (
    <div className="flex flex-col gap-3">
      {colours.map(([k, l]) => (
        <label key={k} className="flex items-center justify-between gap-2">
          <span className="text-sm">{l}</span>
          <input
            type="color"
            value={style[k] as string}
            onChange={(e) => onChange({ ...style, [k]: e.target.value })}
            className="h-9 w-14 cursor-pointer rounded-full"
          />
        </label>
      ))}
      <label>
        <span className={labelClass}>Font</span>
        <select
          value={style.font}
          onChange={(e) => onChange({ ...style, font: e.target.value as FontKey })}
          className={fieldClass}
        >
          {(Object.keys(FONTS) as FontKey[]).map((f) => (
            <option key={f}>{f}</option>
          ))}
        </select>
      </label>
      <AppButton size="sm" variant="tertiary" onClick={() => onChange({ ...DEFAULT_STYLE })}>
        Reset styles
      </AppButton>
    </div>
  );
}

function parseTemplateJson(raw: string): (Snapshot & { name?: string }) | null {
  try {
    const v = JSON.parse(raw) as { name?: unknown; style?: Partial<EmailStyle>; blocks?: unknown };
    if (!Array.isArray(v.blocks)) return null;
    const types = new Set(Object.keys(BLOCK_LABEL));
    const blocks = (v.blocks as Block[])
      .filter((b) => b && typeof b === "object" && types.has(b.type))
      .map((b) => ({ ...b, id: newId() }));
    const font = v.style?.font && v.style.font in FONTS ? v.style.font : DEFAULT_STYLE.font;
    return {
      name: typeof v.name === "string" ? v.name : undefined,
      blocks,
      style: { ...DEFAULT_STYLE, ...v.style, font },
    };
  } catch {
    return null;
  }
}

function slug(s: string) {
  return (
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "email"
  );
}

function download(filename: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
