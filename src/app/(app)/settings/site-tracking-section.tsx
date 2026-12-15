"use client";

import { useState, useTransition } from "react";
import { Copy } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { Switch } from "@/components/ui/switch";
import { saveSiteTrackingAction } from "@/modules/sitevisits/actions";
import { HIGH_INTENT_MAX, VISIT_RETENTION_DAYS, snippetFor } from "@/modules/sitevisits/service";
import type { SiteTrackingView } from "@/modules/sitevisits/types";

const FIELD =
  "border-line bg-card w-full rounded-xl border px-3 py-2 text-sm outline-none focus:border-ink";

/**
 * Settings, Lead sources (E17-06): website visitor tracking. Off until an admin turns it on;
 * then one line of script goes on the organisation's website. Known leads and contacts get
 * their visits on their record; everyone else is only ever a count here.
 */
export function SiteTrackingSection({ view }: { view: SiteTrackingView | "error" }) {
  const start0 = view === "error" ? null : view;
  const [on, setOn] = useState(start0?.enabled ?? false);
  const [banner, setBanner] = useState(start0?.consentBanner ?? false);
  const [pages, setPages] = useState((start0?.highIntent ?? []).join("\n"));
  const [saved, setSaved] = useState({
    on: start0?.enabled ?? false,
    banner: start0?.consentBanner ?? false,
    pages: (start0?.highIntent ?? []).join("\n"),
  });
  const [siteKey, setSiteKey] = useState(start0?.siteKey ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, start] = useTransition();

  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 text-sm md:p-[26px]">
        <h2 className="text-lg font-semibold">Website visitor tracking</h2>
        <p className="text-mute mt-1">The tracking settings didn&apos;t load. Reload the page.</p>
      </section>
    );
  }
  const dirty = on !== saved.on || banner !== saved.banner || pages !== saved.pages;
  const snippet = siteKey ? snippetFor(view.appUrl, siteKey) : null;

  const save = () =>
    start(async () => {
      setProblem(null);
      const res = await saveSiteTrackingAction({
        enabled: on,
        consentBanner: banner,
        highIntent: pages
          .split("\n")
          .map((p) => p.trim())
          .filter(Boolean),
      });
      if (!res.ok) return void setProblem(res.error.fields?.highIntent ?? res.error.message);
      const next = res.data.highIntent.join("\n");
      setPages(next);
      setSiteKey(res.data.siteKey);
      setSaved({ on: res.data.enabled, banner: res.data.consentBanner, pages: next });
      notify.success(res.data.enabled ? "Website tracking is on" : "Website tracking is off");
    });

  const copy = async () => {
    if (!snippet) return;
    try {
      await navigator.clipboard.writeText(snippet);
      notify.success("Copied");
    } catch {
      notify.error("Couldn't copy. Select the line and copy it by hand.");
    }
  };

  return (
    <section
      aria-labelledby="site-tracking"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div className="flex flex-col gap-1">
        <h2 id="site-tracking" className="text-lg font-semibold">
          Website visitor tracking
        </h2>
        <p className="text-mute text-sm">
          See which pages your leads and contacts open on your website. A visitor becomes known when
          they open a tracked link from one of your messages or send your form; their visits then
          show on their record. Everyone else is only counted, never listed.
        </p>
      </div>

      <label className="flex items-center gap-3 text-sm">
        <Switch checked={on} onCheckedChange={setOn} aria-label="Track website visits" />
        <span>{on ? "Visits are tracked" : "Visits are not tracked"}</span>
      </label>
      <label className="flex items-center gap-3 text-sm">
        <Switch
          checked={banner}
          onCheckedChange={setBanner}
          aria-label="Ask visitors before tracking"
        />
        <span>
          {banner
            ? "Visitors are asked first, with a banner on your site"
            : "Visitors are not asked first (use your own cookie notice)"}
        </span>
      </label>

      <label className="flex flex-col gap-1 text-sm sm:max-w-md">
        <span className="text-mute text-xs">
          High-intent pages, one per line (up to {HIGH_INTENT_MAX}). A page covers everything under
          it: /products also covers /products/fibre.
        </span>
        <textarea
          rows={3}
          value={pages}
          onChange={(e) => setPages(e.target.value)}
          aria-invalid={problem ? true : undefined}
          className={FIELD}
          placeholder={"/pricing\n/contact"}
        />
        <span className="text-mute text-xs">
          When a known lead or contact comes back and opens one of these, their owner is told, at
          most once a day.
        </span>
      </label>

      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
      <div>
        <AppButton variant="hero" onClick={save} loading={busy} disabled={!dirty}>
          Save
        </AppButton>
      </div>

      {snippet ? (
        <div className="flex flex-col gap-2">
          <p className="text-sm font-semibold">Add this line to every page of your website</p>
          <p className="text-mute text-xs">
            Paste it just before the closing &lt;/head&gt; tag.{" "}
            {saved.on ? "" : "Tracking is off, so the line does nothing until you turn it on."}
          </p>
          <pre className="bg-soft overflow-x-auto rounded-xl px-3 py-2 text-xs">
            <code>{snippet}</code>
          </pre>
          <div>
            <AppButton size="sm" icon={Copy} onClick={copy}>
              Copy
            </AppButton>
          </div>
        </div>
      ) : (
        <p className="text-mute text-sm">
          Turn tracking on and save to get the line of script for your website.
        </p>
      )}

      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
        {[
          ["Visitors", view.counts.visitors],
          ["Known", view.counts.known],
          ["Anonymous", view.counts.anonymous],
          ["Page views", view.counts.views],
        ].map(([label, n]) => (
          <div key={label} className="bg-soft rounded-xl px-3 py-2">
            <dt className="text-mute text-xs">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
      <p className="text-mute text-xs">
        Counts are for the last 30 days. No IP address is stored, browsers that ask not to be
        tracked are left alone, people on your do-not-contact list are not tracked, and visits are
        removed after {VISIT_RETENTION_DAYS} days.
      </p>
    </section>
  );
}
