"use client";

import { useState, useTransition } from "react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { saveHandoverTemplateAction } from "@/modules/handover/actions";
import { stepLines } from "@/modules/handover/service";
import type { HandoverTemplateView } from "@/modules/handover/types";

type View = { templates: HandoverTemplateView[]; products: { code: string; name: string }[] };

/**
 * Settings, Handover (E19-04): the checklist a won deal's handover starts from. The default
 * covers any product; a product can have its own. One step a line, "step | days after the win".
 */
export function HandoverTemplates({ view }: { view: View | "error" }) {
  const [adding, setAdding] = useState("");
  if (view === "error") {
    return (
      <p className="text-danger text-sm" role="alert">
        The handover checklists didn&apos;t load. Reload the page to try again.
      </p>
    );
  }
  const used = new Set(view.templates.map((t) => t.productCode));
  const free = view.products.filter((p) => !used.has(p.code));
  return (
    <section className="flex flex-col gap-3" data-handover-templates>
      <p className="text-mute text-sm">
        When a deal is won, its handover starts from the checklist for its products, or the default.
        One step a line, with the days after the win it is due: <code>Kick-off call | 3</code>.
      </p>
      {view.templates.map((t) => (
        <TemplateCard key={t.productCode ?? "default"} t={t} />
      ))}
      {adding && (
        <TemplateCard
          key={adding}
          t={{
            productCode: adding,
            productName: view.products.find((p) => p.code === adding)?.name ?? adding,
            steps: [],
            saved: false,
          }}
        />
      )}
      {free.length > 0 && (
        <label className="flex flex-wrap items-center gap-2 text-sm font-semibold">
          Add a checklist for
          <select
            className="bg-soft h-10 rounded-full px-3 font-normal"
            value={adding}
            onChange={(e) => setAdding(e.target.value)}
          >
            <option value="">Pick a product</option>
            {free.map((p) => (
              <option key={p.code} value={p.code}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </section>
  );
}

function TemplateCard({ t }: { t: HandoverTemplateView }) {
  const [text, setText] = useState(stepLines(t.steps));
  const [pending, start] = useTransition();
  const label = `${t.productName} steps`;
  return (
    <form
      aria-label={t.productName}
      data-handover-template={t.productCode ?? "default"}
      className="bg-card rounded-card flex flex-col gap-2 p-4"
      action={() =>
        start(async () => {
          const res = await saveHandoverTemplateAction(t.productCode ?? "", text).catch(() => null);
          if (!res?.ok)
            notify.error(res?.error.message ?? "The checklist wasn't saved. Try again.");
          else notify.success(text.trim() ? "Checklist saved" : "Checklist removed");
        })
      }
    >
      <label className="flex flex-col gap-1 text-sm font-semibold">
        {label}
        <textarea
          rows={Math.max(4, t.steps.length + 1)}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="bg-soft rounded-2xl px-3 py-2 font-mono text-[13px] font-normal"
        />
      </label>
      <div className="flex items-center gap-2">
        <AppButton type="submit" size="sm" disabled={pending}>
          {pending ? "Saving..." : "Save checklist"}
        </AppButton>
        {!t.saved && t.productCode === null && (
          <span className="text-mute text-xs">The built-in default, until you save your own.</span>
        )}
      </div>
    </form>
  );
}
