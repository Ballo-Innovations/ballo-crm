"use client";

import { useState, useTransition } from "react";
import { Copy, Download, ExternalLink, Pencil } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { DockedDrawer } from "@/components/shared/docked-drawer";
import { cn } from "@/lib/utils";
import { savePublicPageAction } from "@/modules/publicpages/actions";

import type { CapturePage } from "./forms-section";
import { FollowUp } from "./follow-up";

const link =
  "inline-flex h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-semibold";

/**
 * One form in Lead capture: its QR code and address to share, the poster and the QR code to
 * download, its questions, whether it takes answers, and a follow-up for the people it brought in.
 */
export function FormPanel({
  page,
  url,
  open,
  onClose,
  onEdit,
}: {
  page: CapturePage;
  url: string;
  open: boolean;
  onClose: () => void;
  onEdit: () => void;
}) {
  const [active, setActive] = useState(page.active);
  const [saving, startSave] = useTransition();

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      notify.success("Link copied");
    } catch {
      notify.error("Couldn't copy the link. Select it and copy it instead.");
    }
  };

  const toggle = (next: boolean) =>
    startSave(async () => {
      setActive(next);
      const res = await savePublicPageAction({
        id: page.id,
        kind: page.kind,
        slug: page.slug,
        title: page.title,
        intro: page.intro,
        fields: page.fields,
        consentText: page.consentText,
        thankYou: page.thankYou,
        active: next,
        minutes: page.minutes,
        ownerIds: page.ownerIds,
        weekdays: page.weekdays,
        startMinute: page.startMinute,
        endMinute: page.endMinute,
      });
      if (!res.ok) {
        setActive(!next);
        return void notify.error(res.error.message);
      }
      notify.success(next ? "The form is taking answers" : "The form is paused");
    });

  return (
    <DockedDrawer
      open={open}
      onClose={onClose}
      record={false}
      title={page.title}
      subtitle={`${page.submissions} ${page.submissions === 1 ? "answer" : "answers"} · ${active ? "Live" : "Paused"}`}
    >
      <div className="flex flex-col gap-6">
        <section
          aria-label="Share"
          className="bg-soft flex flex-col items-center gap-4 rounded-3xl p-5"
        >
          <div
            className="bg-card w-full max-w-[240px] rounded-2xl p-3 [&_svg]:h-auto [&_svg]:w-full"
            role="img"
            aria-label={`QR code that opens ${url}`}
            // The SVG is drawn on the server by the qrcode library from the form's own address.
            dangerouslySetInnerHTML={{ __html: page.qrSvg }}
          />
          <div className="bg-card flex w-full items-center gap-2 rounded-2xl py-1.5 pr-1.5 pl-4">
            <span className="min-w-0 flex-1 truncate text-sm" title={url}>
              {url}
            </span>
            <button
              type="button"
              onClick={copy}
              aria-label="Copy the link"
              className="hover:bg-soft grid size-9 shrink-0 place-items-center rounded-full"
            >
              <Copy className="size-4" />
            </button>
          </div>
          <div className="grid w-full grid-cols-2 gap-2">
            <a
              href={`/leads/forms/${page.id}/poster`}
              download
              className={cn(link, "bg-signal text-signal-fg hover:opacity-90")}
            >
              <Download className="size-4" /> Poster (PDF)
            </a>
            <a
              href={`/leads/forms/${page.id}/qr`}
              download
              className={cn(link, "border-ink hover:bg-card border-[1.5px]")}
            >
              <Download className="size-4" /> QR code (PNG)
            </a>
          </div>
          <a
            href={url}
            target="_blank"
            rel="noreferrer"
            className="text-mute inline-flex items-center gap-1 text-sm underline"
          >
            Open the form <ExternalLink className="size-3.5" />
          </a>
        </section>

        {page.kind === "FORM" && <FollowUp pageId={page.id} open={open} />}

        <section aria-labelledby={`q-${page.id}`} className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <h3 id={`q-${page.id}`} className="text-mute text-sm font-semibold">
              Questions ({page.fields.length})
            </h3>
            <AppButton variant="ghost" size="sm" icon={Pencil} onClick={onEdit}>
              Edit
            </AppButton>
          </div>
          <ul className="divide-line flex flex-col divide-y">
            {page.fields.map((f) => (
              <li key={f.key} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span>{f.label}</span>
                {f.required && <span className="text-mute text-xs">Required</span>}
              </li>
            ))}
            {page.consentText && (
              <li className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span>{page.consentText}</span>
                <span className="text-mute text-xs">Consent</span>
              </li>
            )}
          </ul>
        </section>

        <label className="flex items-center gap-3 text-sm font-semibold">
          <input
            type="checkbox"
            className="accent-ink size-5"
            checked={active}
            disabled={saving}
            onChange={(e) => toggle(e.target.checked)}
          />
          Taking answers
        </label>
      </div>
    </DockedDrawer>
  );
}
