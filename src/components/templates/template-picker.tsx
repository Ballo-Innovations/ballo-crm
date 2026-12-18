"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { FileText } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { useVocabulary } from "@/components/industry/industry-provider";
import { AppButton } from "@/components/shared/app-button";
import { LoaderPill } from "@/components/shared/page-states";
import { listComposerTemplatesAction, resolveTemplateAction } from "@/modules/templates/actions";
import { mergeFieldLabels } from "@/modules/templates/service";
import type { ResolvedTemplate, TemplateRow } from "@/modules/templates/types";

import { FieldText } from "./field-text";

type Channel = TemplateRow["channel"];
type State = TemplateRow[] | "loading" | "error" | null;

/**
 * Insert template (E14-04): the composer's picker. Lists the channel's templates (and the
 * record's stage's, first), fills the chosen one in from the record and hands the text to the
 * composer, where the rep can still edit it. Fields with no value come back named.
 */
export function TemplatePicker({
  channel,
  stageKey,
  subject,
  onInsert,
}: {
  channel: Channel;
  stageKey?: string | null;
  subject: { type: "contact" | "lead" | "opportunity"; id: string };
  onInsert: (resolved: ResolvedTemplate) => void;
}) {
  const labels = mergeFieldLabels(useVocabulary());
  const [state, setState] = useState<State>(null);
  const [canManage, setCanManage] = useState(false);
  const [, startLoad] = useTransition();
  const [picking, startPick] = useTransition();
  const [pickedId, setPickedId] = useState<string | null>(null);
  const open = state !== null;

  function load() {
    setState("loading");
    startLoad(async () => {
      const res = await listComposerTemplatesAction({ channel, stageKey: stageKey ?? "" });
      if (res.ok) setCanManage(res.data.canManage);
      setState(res.ok ? res.data.templates : "error");
    });
  }

  function pick(template: TemplateRow) {
    setPickedId(template.id);
    startPick(async () => {
      const res = await resolveTemplateAction(template.id, subject);
      setPickedId(null);
      if (!res.ok) {
        notify.error(res.error.message);
        return;
      }
      onInsert(res.data);
      setState(null);
    });
  }

  return (
    <div className="flex flex-col gap-2">
      <div>
        <AppButton
          type="button"
          variant="tertiary"
          size="sm"
          icon={FileText}
          aria-expanded={open}
          onClick={() => (open ? setState(null) : load())}
        >
          Insert template
        </AppButton>
      </div>
      {open && (
        <div
          role="group"
          aria-label="Templates"
          className="border-line bg-card flex flex-col gap-1 rounded-2xl border p-2"
        >
          {state === "loading" && (
            <div className="grid place-items-center py-3">
              <LoaderPill label="Loading templates" />
            </div>
          )}
          {state === "error" && (
            <div className="flex flex-wrap items-center gap-2 p-2 text-sm" role="alert">
              <span>The templates didn&apos;t load.</span>
              <AppButton type="button" variant="secondary" size="sm" onClick={load}>
                Try again
              </AppButton>
            </div>
          )}
          {Array.isArray(state) && state.length === 0 && (
            <p className="text-mute p-2 text-sm">
              No templates for this channel yet.{" "}
              {canManage ? (
                <Link href="/templates" className="text-ink font-semibold underline">
                  Write one
                </Link>
              ) : (
                "Ask a manager to add one."
              )}
            </p>
          )}
          {Array.isArray(state) && state.length > 0 && (
            <ul className="flex max-h-56 flex-col gap-1 overflow-y-auto">
              {state.map((t) => (
                <li key={t.id}>
                  <button
                    type="button"
                    disabled={picking}
                    onClick={() => pick(t)}
                    className="hover:bg-soft focus-visible:bg-soft flex w-full flex-col rounded-xl px-3 py-2 text-left outline-none disabled:opacity-60"
                  >
                    <span className="text-sm font-semibold">
                      {t.name}
                      {pickedId === t.id ? " ..." : ""}
                    </span>
                    <span className="text-mute line-clamp-2 text-xs">
                      <FieldText text={t.body} labels={labels} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {Array.isArray(state) && state.length > 0 && canManage && (
            <Link
              href="/templates"
              className="text-mute hover:text-ink px-3 py-1 text-xs underline underline-offset-2"
            >
              Manage templates
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
