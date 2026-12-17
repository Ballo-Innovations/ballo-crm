"use client";

// AI input views on forms (design system, "AI input modes on forms"): round icon buttons switch
// between ways of filling a form. The AI view comes first and opens by default; the Form view
// (pencil) is always last. The form stays mounted while hidden, so an AI view fills its fields
// and the person checks them in the Form view before saving.

import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
} from "react";
import { Mic, PencilLine, Square, type LucideIcon } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { fillFormAction } from "@/modules/assist/actions";
import type { FillableForm } from "@/modules/assist/types";

export type InputView = {
  key: string;
  label: string;
  icon: LucideIcon;
  /** Hidden when false, for example Talk in a browser without speech recognition. */
  available?: boolean;
  content: React.ReactNode;
};

type ViewsApi = { view: string; show: (key: string) => void; showForm: () => void };
const ViewsContext = createContext<ViewsApi | null>(null);

/** The switcher's controls, for views that move to the form after filling it. */
export function useInputViews(): ViewsApi {
  return useContext(ViewsContext) ?? { view: "form", show: () => {}, showForm: () => {} };
}

export const FORM_VIEW = "form";

/**
 * The switcher and the views. `form` is the normal form's fields; leave it out for a form that
 * has only AI views (the report builder). `initial` overrides the first AI view, for example
 * "form" when editing an existing record.
 */
export function InputViews({
  views,
  form,
  formLabel = "Form",
  initial,
  view: controlled,
  onViewChange,
  className,
}: {
  views: InputView[];
  form?: React.ReactNode;
  formLabel?: string;
  initial?: string;
  /** Controlled: the parent owns the view, for example to show the form when saving fails. */
  view?: string;
  onViewChange?: (key: string) => void;
  className?: string;
}) {
  const shown = views.filter((v) => v.available !== false);
  const all = form
    ? [...shown, { key: FORM_VIEW, label: formLabel, icon: PencilLine, content: null }]
    : shown;
  const [own, setOwn] = useState(initial ?? all[0]?.key ?? FORM_VIEW);
  const view = controlled ?? own;
  const setView = (key: string) => {
    setOwn(key);
    onViewChange?.(key);
  };
  const current = all.find((v) => v.key === view) ?? all[0];
  const id = useId();
  const api: ViewsApi = {
    view: current?.key ?? FORM_VIEW,
    show: setView,
    showForm: () => setView(FORM_VIEW),
  };

  return (
    <ViewsContext.Provider value={api}>
      <div className={cn("flex flex-col gap-3", className)}>
        {all.length > 1 && (
          <div className="flex items-center gap-1.5">
            <span id={`${id}-label`} className="text-mute mr-auto text-[13px]" aria-live="polite">
              {current?.label}
            </span>
            {/* Each icon button says what it is on hover and on keyboard focus (page review). */}
            <TooltipProvider delayDuration={200}>
              <div role="tablist" aria-labelledby={`${id}-label`} className="flex gap-1.5">
                {all.map((v) => {
                  const Icon = v.icon;
                  const on = v.key === current?.key;
                  return (
                    <Tooltip key={v.key}>
                      <TooltipTrigger asChild>
                        <button
                          type="button"
                          role="tab"
                          id={`${id}-tab-${v.key}`}
                          aria-selected={on}
                          aria-controls={`${id}-panel`}
                          aria-label={v.label}
                          data-view={v.key}
                          onClick={() => setView(v.key)}
                          className={cn(
                            "focus-visible:ring-ink grid size-9 shrink-0 place-items-center rounded-full border outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
                            on
                              ? "bg-ink text-shell border-ink"
                              : "bg-card border-line text-ink hover:bg-soft",
                          )}
                        >
                          <Icon aria-hidden className="size-[17px]" strokeWidth={2} />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom" sideOffset={6}>
                        {v.label}
                      </TooltipContent>
                    </Tooltip>
                  );
                })}
              </div>
            </TooltipProvider>
          </div>
        )}
        <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-tab-${current?.key}`}>
          {shown.map((v) => (
            <div key={v.key} hidden={v.key !== current?.key}>
              {v.content}
            </div>
          ))}
          {form && <div hidden={current?.key !== FORM_VIEW}>{form}</div>}
        </div>
      </div>
    </ViewsContext.Provider>
  );
}

/**
 * Reads form values out of text with Brutus (rules when Brutus is off). Calls `onValues` with
 * what it found, or tells the person nothing fitted. Never saves anything.
 */
export function useAssistFill(
  form: FillableForm,
  onValues: (values: Record<string, string>, source: "brutus" | "rules") => void,
  /** quiet: no toasts, for a second reading of the same text (the account form's contact). */
  opts: { quiet?: boolean } = {},
) {
  const [pending, start] = useTransition();
  function fill(text: string, context?: Record<string, string>) {
    if (text.trim().length < 3) {
      if (opts.quiet) return;
      notify.info("Give Brutus a bit more to go on.");
      return;
    }
    start(async () => {
      const res = await fillFormAction({ form, text, context });
      if (!res.ok) {
        if (!opts.quiet) notify.error(res.error.message);
        return;
      }
      if (Object.keys(res.data.values).length === 0) {
        if (opts.quiet) return onValues({}, res.data.source);
        notify.info("Nothing in that fits this form. Try more detail, or use the form.");
        return;
      }
      onValues(res.data.values, res.data.source);
    });
  }
  return { fill, pending };
}

const BOX =
  "bg-soft focus:border-ink focus:bg-card w-full rounded-[22px] border-[1.5px] border-transparent px-[18px] py-3 text-[15px] outline-none";

/** Paste text, press the button: the form is filled from it. */
export function PasteView({
  placeholder,
  button = "Fill the form",
  pending,
  onText,
  rows = 5,
}: {
  placeholder: string;
  button?: string;
  pending: boolean;
  onText: (text: string) => void;
  rows?: number;
}) {
  const [text, setText] = useState("");
  return (
    <div className="flex flex-col gap-2.5">
      <textarea
        aria-label={placeholder}
        placeholder={placeholder}
        rows={rows}
        value={text}
        onChange={(e) => setText(e.target.value)}
        className={BOX}
      />
      <AiButton pending={pending} onClick={() => onText(text)}>
        {button}
      </AiButton>
    </div>
  );
}

/** One line of words, Enter or the button fills the form. */
export function SayView({
  placeholder,
  button = "Fill the form",
  pending,
  onText,
  defaultValue = "",
}: {
  placeholder: string;
  button?: string;
  pending: boolean;
  onText: (text: string) => void;
  defaultValue?: string;
}) {
  const [text, setText] = useState(defaultValue);
  return (
    <div className="flex flex-col gap-2.5">
      <input
        aria-label={placeholder}
        placeholder={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            onText(text);
          }
        }}
        className={cn(BOX, "h-[50px] rounded-full py-0")}
      />
      <AiButton pending={pending} onClick={() => onText(text)}>
        {button}
      </AiButton>
    </div>
  );
}

export function AiButton({
  pending,
  onClick,
  type = "button",
  children,
}: {
  pending: boolean;
  onClick?: () => void;
  type?: "button" | "submit";
  children: React.ReactNode;
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={pending}
      aria-busy={pending}
      className="bg-ink text-shell focus-visible:ring-ink inline-flex h-10 w-fit items-center gap-1.5 rounded-full px-4 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-offset-2 disabled:opacity-60"
    >
      <span aria-hidden>✦</span>
      {pending ? "Brutus is reading…" : children}
    </button>
  );
}

// --- Talk: the browser's own speech recognition, no new dependency -------------------------

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult:
    | ((e: {
        resultIndex: number;
        results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
      }) => void)
    | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** True once mounted in a browser that can turn speech into text. */
export function useSpeechSupported(): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => setOk(recognitionCtor() !== null), []);
  return ok;
}

const SPEECH_ERRORS: Record<string, string> = {
  "not-allowed": "Allow the microphone in your browser to talk to Brutus.",
  "service-not-allowed": "Allow the microphone in your browser to talk to Brutus.",
  "no-speech": "Brutus did not hear anything. Try again a little closer.",
  "audio-capture": "No microphone was found.",
  network: "Speech needs a connection. Type instead, or try again.",
};

/**
 * Tap, talk, tap again. What was heard appears in a box the person can correct, then the form
 * is filled from it, the same path as pasted text.
 */
export function TalkView({
  hint,
  pending,
  onText,
}: {
  hint: string;
  pending: boolean;
  onText: (text: string) => void;
}) {
  const [listening, setListening] = useState(false);
  const [text, setText] = useState("");
  const rec = useRef<Recognition | null>(null);
  const base = useRef("");

  useEffect(() => () => rec.current?.stop(), []);

  function toggle() {
    if (listening) {
      rec.current?.stop();
      return;
    }
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = "en-ZM";
    r.continuous = true;
    r.interimResults = true;
    base.current = text ? `${text.trim()} ` : "";
    r.onresult = (e) => {
      let heard = "";
      for (let i = 0; i < e.results.length; i += 1) heard += e.results[i]![0]!.transcript;
      setText(base.current + heard.trim());
    };
    r.onerror = (e) => {
      if (e.error !== "aborted")
        notify.error(SPEECH_ERRORS[e.error] ?? "Brutus could not hear that. Try again.");
    };
    r.onend = () => setListening(false);
    rec.current = r;
    r.start();
    setListening(true);
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <button
        type="button"
        onClick={toggle}
        aria-pressed={listening}
        aria-label={listening ? "Stop listening" : "Start talking"}
        className={cn(
          "bg-ink text-shell focus-visible:ring-ink grid size-[72px] place-items-center rounded-full transition-shadow outline-none focus-visible:ring-2 focus-visible:ring-offset-4",
          listening && "shadow-[0_0_0_10px_var(--line),0_0_0_20px_var(--soft)]",
        )}
      >
        {listening ? (
          <Square aria-hidden className="size-6" />
        ) : (
          <Mic aria-hidden className="size-7" />
        )}
      </button>
      <p className="text-mute text-[13px]" aria-live="polite">
        {listening ? "Listening… tap to stop" : text ? "Check what Brutus heard" : hint}
      </p>
      {(text || listening) && (
        <textarea
          aria-label="What Brutus heard"
          rows={3}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className={BOX}
        />
      )}
      {text && !listening && (
        <div className="w-full">
          <AiButton pending={pending} onClick={() => onText(text)}>
            Fill the form
          </AiButton>
        </div>
      )}
    </div>
  );
}

// --- Drop anything: text, a text or email file, or a photo -----------------------------------

const TEXT_FILE = /\.(txt|eml|vcf|csv|md)$/i;
const MAX_TEXT_FILE = 200_000;

/** A photo as a JPEG data URL no wider or taller than `max` pixels, so uploads stay small. */
async function shrinkPhoto(file: File, max = 1600): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error("unreadable"));
      i.src = url;
    });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Drop, paste or pick: a photo goes to `onImage` (shrunk first), a text or email file and pasted
 * text go to `onText`. One box, so the person does not have to decide which kind it is.
 */
export function DropView({
  hint,
  pending,
  onText,
  onImage,
}: {
  hint: string;
  pending: boolean;
  onText: (text: string) => void;
  onImage?: (dataUrl: string) => void;
}) {
  const [over, setOver] = useState(false);
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);

  async function take(file: File) {
    if (file.type.startsWith("image/")) {
      if (!onImage) return void notify.info("Photos are not read here. Paste the text instead.");
      try {
        onImage(await shrinkPhoto(file));
      } catch {
        notify.error("That photo could not be opened. Try a JPG or PNG.");
      }
      return;
    }
    if (
      file.type.startsWith("text/") ||
      TEXT_FILE.test(file.name) ||
      file.type === "message/rfc822"
    ) {
      const body = (await file.text()).slice(0, MAX_TEXT_FILE);
      setText(body);
      onText(body);
      return;
    }
    notify.info("Drop a photo, an email or a text file, or paste the text.");
  }

  return (
    <div className="flex flex-col gap-2.5">
      <div
        role="button"
        tabIndex={0}
        aria-label={`${hint}. Press Enter to pick a file`}
        onClick={() => input.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            input.current?.click();
          }
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          const file = e.dataTransfer.files[0];
          if (file) void take(file);
          else {
            const dropped = e.dataTransfer.getData("text/plain");
            if (dropped) {
              setText(dropped);
              onText(dropped);
            }
          }
        }}
        className={cn(
          "focus-visible:ring-ink flex cursor-pointer flex-col items-center gap-1 rounded-[22px] border-[1.5px] border-dashed px-4 py-6 text-center outline-none focus-visible:ring-2",
          over ? "border-ink bg-soft" : "border-bar2 hover:border-ink",
        )}
      >
        <span className="text-[14px] font-semibold">{pending ? "Brutus is reading…" : hint}</span>
        <span className="text-mute text-[12px]">
          Drop it here, or click to pick a file or take a photo
        </span>
        <input
          ref={input}
          type="file"
          accept="image/*,.txt,.eml,.vcf,.csv,text/plain"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void take(file);
            e.target.value = "";
          }}
        />
      </div>
      <textarea
        aria-label="Or paste the text here"
        placeholder="Or paste the text here"
        rows={3}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onPaste={(e) => {
          const file = e.clipboardData.files[0];
          if (file?.type.startsWith("image/")) {
            e.preventDefault();
            void take(file);
          }
        }}
        className={BOX}
      />
      {text.trim() && (
        <AiButton pending={pending} onClick={() => onText(text)}>
          Fill the form
        </AiButton>
      )}
    </div>
  );
}
