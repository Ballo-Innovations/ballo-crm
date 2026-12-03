"use client";

import { useRef, useState, useTransition } from "react";
import { Info } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { LeadProfileEditor, type ProfileErrors } from "@/components/shared/lead-profile-editor";
import { ErrorState, GhostRows, LoaderPill } from "@/components/shared/page-states";
import { saveLeadProfileAction } from "@/modules/lead-profile/actions";
import {
  formToInput,
  profileFieldErrors,
  profileToForm,
  type LeadProfileForm,
} from "@/modules/lead-profile/service";
import type { LeadProfileView } from "@/modules/lead-profile/types";

const FIX_TOAST = "lead-profile-errors";

/**
 * Settings, Lead profile (E13-45): what the organisation sells, to whom and where. Every lead
 * source, enricher and the fit score read it. ADMIN only; the Lead sources page (E13-09) links
 * here.
 */
export function LeadProfileTab({ view }: { view: LeadProfileView | "error" }) {
  const router = useRouter();
  if (view === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="Couldn't load the lead profile"
          text="The server didn't respond. Your profile is safe: try again in a moment."
          onRetry={() => router.refresh()}
        />
      </section>
    );
  }
  return <LeadProfileFormView view={view} />;
}

function LeadProfileFormView({ view }: { view: LeadProfileView }) {
  const router = useRouter();
  const section = useRef<HTMLElement>(null);
  const [saved, setSaved] = useState(() => profileToForm(view.profile));
  const [form, setForm] = useState(saved);
  const [stored, setStored] = useState(view.profile.saved);
  const [ready, setReady] = useState(view.ready);
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const dirty = JSON.stringify(form) !== JSON.stringify(saved);

  const change = (patch: Partial<LeadProfileForm>, field: string) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors((all) => Object.fromEntries(Object.entries(all).filter(([k]) => k !== field)));
    setFormError(null);
  };

  const save = () =>
    start(async () => {
      const res = await saveLeadProfileAction(formToInput(form));
      if (res.ok) {
        const next = profileToForm(res.data.profile);
        setSaved(next);
        setForm(next);
        setStored(true);
        setReady(res.data.ready);
        setErrors({});
        notify.dismiss(FIX_TOAST);
        notify.success("Lead profile saved");
        router.refresh();
        return;
      }
      const refused = profileFieldErrors(res.error.fields);
      const { _form: form_, ...fields } = refused;
      setErrors(fields);
      if (Object.keys(fields).length) {
        notify.error("Fix the highlighted fields", { id: FIX_TOAST });
        setTimeout(
          () => section.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus(),
          50,
        );
      } else {
        setFormError(form_ ?? res.error.message);
      }
    });

  return (
    <section
      ref={section}
      aria-labelledby="lp-heading"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div>
        <h2 id="lp-heading" className="text-lg font-semibold">
          Lead profile
        </h2>
        <p className="text-mute mt-1 max-w-[720px] text-sm leading-normal">
          What you sell, to whom and where. Every lead source searches with it and every new lead is
          scored against it.
        </p>
      </div>
      {!stored && (
        <p
          data-testid="lead-profile-template"
          className="bg-main flex items-start gap-2 rounded-2xl px-4 py-3 text-sm"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          This is the starting template. Add who you sell to and save it, so lead sources can search
          for you.
        </p>
      )}
      {!ready && (
        <p
          data-testid="lead-profile-not-ready"
          className="bg-main text-mute flex items-start gap-2 rounded-2xl px-4 py-3 text-sm"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          Lead sources that search by your profile are not set up: add at least one sector or search
          phrase.
        </p>
      )}
      {formError && (
        <p
          role="alert"
          className="bg-danger/10 text-danger flex items-start gap-2 rounded-2xl px-4 py-3 text-sm font-medium"
        >
          <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
          {formError}
        </p>
      )}
      <LeadProfileEditor
        form={form}
        errors={errors}
        catalogue={view.catalogue}
        sectorOptions={view.sectorOptions.map((o) => ({ value: o.key, label: o.name }))}
        onChange={change}
        disabled={saving}
      />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-mute text-sm" aria-live="polite">
          {dirty ? "You have unsaved changes." : "No unsaved changes."}
        </p>
        <div className="flex flex-wrap gap-2.5">
          <AppButton
            variant="secondary"
            onClick={() => {
              setForm(saved);
              setErrors({});
              setFormError(null);
            }}
            disabled={!dirty || saving}
          >
            Discard changes
          </AppButton>
          <AppButton onClick={save} loading={saving} disabled={!dirty && stored}>
            Save profile
          </AppButton>
        </div>
      </div>
    </section>
  );
}

/** While the profile is read. */
export function LeadProfileLoading() {
  return (
    <section
      aria-busy
      className="bg-card rounded-card flex flex-col items-start gap-4 p-4 md:p-[26px]"
    >
      <LoaderPill label="Loading lead profile" />
      <div className="w-full">
        <GhostRows count={5} />
      </div>
    </section>
  );
}
