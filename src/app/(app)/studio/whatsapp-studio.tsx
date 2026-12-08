"use client";

import { useEffect, useState } from "react";
import { RefreshCw, Send, Trash2 } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { GhostRows } from "@/components/shared/page-states";
import { cn } from "@/lib/utils";
import { waName, waProblems, waVariables } from "@/modules/studio/service";

import { PhonePreview } from "./phone-preview";
import { areaClass, fieldClass, labelClass, uid, useStored, when } from "./store";

type Status = "PENDING" | "APPROVED" | "REJECTED";
type WaTemplate = {
  id: string;
  name: string;
  language: string;
  category: "UTILITY" | "MARKETING";
  body: string;
  samples: Record<string, string>;
  status: Status;
  reason?: string;
  submittedAt: string;
};

const LANGUAGES = [
  ["en_US", "English (US)"],
  ["en_GB", "English (UK)"],
  ["fr", "French"],
  ["pt_BR", "Portuguese"],
] as const;

/** What a reviewer would say: shouting, too many emoji or a pushy word get turned down. */
function review(t: WaTemplate): { status: Status; reason?: string } {
  if (/[A-Z]{6,}/.test(t.body) || /!!/.test(t.body))
    return { status: "REJECTED", reason: "Reads as spam: capitals or repeated !!" };
  if ((t.body.match(/\p{Extended_Pictographic}/gu) ?? []).length > 4)
    return { status: "REJECTED", reason: "Too many emoji" };
  if (t.category === "UTILITY" && /\b(off|discount|sale|offer|win)\b/i.test(t.body))
    return {
      status: "REJECTED",
      reason: "Promotional words in a Utility template: submit it as Marketing",
    };
  return { status: "APPROVED" };
}

const STATUS_CLASS: Record<Status, string> = {
  APPROVED: "bg-[#e3f2d0] text-[#2f5a0c] border-[#c7e3a3]",
  REJECTED: "bg-[#fbe1df] text-[#8a1c14] border-[#f3c3bf]",
  PENDING: "bg-[#fdf0d2] text-[#7a5300] border-[#f3dc9f]",
};

/**
 * WhatsApp templates must be approved by Meta before a campaign can use them. Front end only:
 * the review is simulated in this browser from Meta's common rejection reasons.
 */
export function WhatsAppStudio() {
  const [items, setItems, ready] = useStored<WaTemplate[]>("whatsapp", []);
  const [name, setName] = useState("");
  const [language, setLanguage] = useState("en_US");
  const [category, setCategory] = useState<WaTemplate["category"]>("UTILITY");
  const [body, setBody] = useState("");
  const [samples, setSamples] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);

  // Pending reviews settle a few seconds after they are sent.
  useEffect(() => {
    if (!items.some((t) => t.status === "PENDING")) return;
    const timer = setTimeout(() => {
      setItems((all) =>
        all.map((t) =>
          t.status === "PENDING" && Date.now() - Date.parse(t.submittedAt) > 4000
            ? { ...t, ...review(t) }
            : t,
        ),
      );
    }, 4200);
    return () => clearTimeout(timer);
  }, [items, setItems]);

  const clean = waName(name);
  const vars = waVariables(body);
  const problems = [
    ...waProblems(clean, body),
    ...(items.some((t) => t.name === clean && t.language === language)
      ? ["A template with this name and language exists."]
      : []),
    ...vars
      .filter((n) => !samples[n]?.trim())
      .map((n) => `Give an example for {{${n}}}; Meta needs one.`),
  ];
  const example = body.replace(/\{\{(\d+)\}\}/g, (w, n: string) => samples[n] || w);

  function submit() {
    setTried(true);
    if (problems.length) return;
    const t: WaTemplate = {
      id: uid("w"),
      name: clean,
      language,
      category,
      body,
      samples,
      status: "PENDING",
      submittedAt: new Date().toISOString(),
    };
    setItems((all) => [t, ...all]);
    notify.success(`${clean} sent for review`);
    setName("");
    setBody("");
    setSamples({});
    setTried(false);
  }

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <div>
          <h2 className="text-lg font-semibold">New WhatsApp template</h2>
          <p className="text-mute text-sm">
            Meta must approve it before campaigns can use it. Here the review is simulated.
          </p>
        </div>
        <label>
          <span className={labelClass}>Name</span>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="order_ready"
            className={fieldClass}
            aria-invalid={tried && !clean}
          />
          {name && clean !== name && (
            <span className="text-mute mt-1 block text-xs">
              Sent as <code>{clean || "..."}</code>
            </span>
          )}
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            <span className={labelClass}>Language</span>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className={fieldClass}
            >
              {LANGUAGES.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <div>
            <span className={labelClass}>Category</span>
            <div className="bg-soft flex gap-1 rounded-full p-1">
              {(["UTILITY", "MARKETING"] as const).map((c) => (
                <button
                  key={c}
                  type="button"
                  aria-pressed={category === c}
                  onClick={() => setCategory(c)}
                  className={cn(
                    "flex-1 rounded-full py-2 text-sm font-semibold",
                    category === c ? "bg-card shadow-sm" : "",
                  )}
                >
                  {c === "UTILITY" ? "Utility" : "Marketing"}
                </button>
              ))}
            </div>
          </div>
        </div>
        <label>
          <span className={labelClass}>Body</span>
          <textarea
            rows={5}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Your order {{1}} is ready for collection at {{2}}."
            className={areaClass}
          />
          <span className="text-mute mt-1 block text-xs">
            Use {"{{1}}"}, {"{{2}}"} for the parts that change per person.
          </span>
        </label>
        {vars.length > 0 && (
          <div className="grid gap-2 sm:grid-cols-2">
            {vars.map((n) => (
              <label key={n}>
                <span className={labelClass}>Example for {`{{${n}}}`}</span>
                <input
                  value={samples[n] ?? ""}
                  onChange={(e) => setSamples((s) => ({ ...s, [n]: e.target.value }))}
                  className={fieldClass}
                />
              </label>
            ))}
          </div>
        )}
        {tried && problems.length > 0 && (
          <ul className="flex flex-col gap-1 text-sm" role="alert">
            {problems.map((p) => (
              <li key={p} className="text-danger">
                {p}
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-start gap-4">
          <AppButton variant="hero" icon={Send} onClick={submit}>
            Submit to Meta
          </AppButton>
        </div>
        <PhonePreview channel="whatsapp" sender="Infratel" text={example} />
      </section>

      <section className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">Submitted</h2>
          <AppButton
            size="sm"
            variant="ghost"
            icon={RefreshCw}
            onClick={() => setItems((all) => [...all])}
          >
            Refresh
          </AppButton>
        </div>
        {!ready ? (
          <GhostRows count={3} />
        ) : items.length === 0 ? (
          <p className="text-mute py-8 text-center text-sm">Nothing sent for approval yet.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((t) => (
              <li key={t.id} className="bg-soft flex flex-col gap-1.5 rounded-[20px] p-4">
                <div className="flex items-center gap-2">
                  <code className="min-w-0 flex-1 truncate text-sm font-semibold">{t.name}</code>
                  <span
                    className={cn(
                      "rounded-full border px-2.5 py-1 text-xs font-semibold",
                      STATUS_CLASS[t.status],
                    )}
                  >
                    {t.status === "PENDING"
                      ? "In review"
                      : t.status === "APPROVED"
                        ? "Approved"
                        : "Rejected"}
                  </span>
                  <AppButton
                    size="sm"
                    variant="ghost"
                    icon={Trash2}
                    aria-label={`Delete ${t.name}`}
                    onClick={() => {
                      const before = items;
                      setItems((all) => all.filter((x) => x.id !== t.id));
                      notify.undoable(`Deleted ${t.name}`, () => setItems(before));
                    }}
                  />
                </div>
                <p className="text-mute text-xs">
                  {t.language} · {t.category === "UTILITY" ? "Utility" : "Marketing"} ·{" "}
                  {when(t.submittedAt)}
                </p>
                <p className="line-clamp-3 text-sm">{t.body}</p>
                {t.reason && <p className="text-danger text-xs">{t.reason}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
