"use client";

import { useId, useState, useTransition } from "react";
import { Info, TriangleAlert } from "lucide-react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { LocaleSelect } from "@/components/shared/locale-select";
import { ErrorState, LoaderPill } from "@/components/shared/page-states";
import { formatFor } from "@/lib/format";
import { minorUnitDigits } from "@/lib/money";
import { updateOrganisationLocaleAction } from "@/modules/organisations/actions";
import type { OrganisationSettings } from "@/modules/organisations/types";

/** An amount a deal might hold, to show what a change of currency does to it: 250,000. */
const SAMPLE_MINOR = 25_000_000;
/** A fixed instant for the date preview, so the server and the browser print the same. */
const SAMPLE_AT = "2026-11-23T08:42:00Z";

/** Shown while the settings load. */
export function OrganisationLoading() {
  return (
    <section aria-busy className="bg-card rounded-card p-4 md:p-[26px]">
      <LoaderPill label="Loading the organisation settings" />
    </section>
  );
}

/**
 * Settings > Organisation (E12-16, ADMIN only): the currency the organisation's money is shown
 * in and the time zone its dates are shown in and its nightly job keeps to. Amounts are never
 * converted, so a change of currency with money recorded is explained and must be confirmed.
 */
export function OrganisationTab({ settings }: { settings: OrganisationSettings | "error" }) {
  const router = useRouter();
  if (settings === "error") {
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState
          title="Couldn't load the organisation settings"
          onRetry={() => router.refresh()}
        />
      </section>
    );
  }
  return <LocaleForm key={`${settings.currency}-${settings.timeZone}`} settings={settings} />;
}

function LocaleForm({ settings }: { settings: OrganisationSettings }) {
  const router = useRouter();
  const confirmId = useId();
  const [currency, setCurrency] = useState(settings.currency);
  const [timeZone, setTimeZone] = useState(settings.timeZone);
  const [confirmed, setConfirmed] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();

  const changed = currency !== settings.currency || timeZone !== settings.timeZone;
  const currencyChanged = currency !== settings.currency;
  const warn = currencyChanged && settings.hasMoney;
  const otherDecimals = warn && minorUnitDigits(currency) !== minorUnitDigits(settings.currency);
  const before = formatFor(settings);
  const after = formatFor({ currency, timeZone });

  function save(e: React.FormEvent) {
    e.preventDefault();
    start(async () => {
      const res = await updateOrganisationLocaleAction({
        currency,
        timeZone,
        confirmCurrency: confirmed,
      });
      if (res.ok) {
        setErrors({});
        notify.success("Currency and time zone saved");
        router.refresh();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (!res.error.fields) notify.error(res.error.message);
    });
  }

  return (
    <form
      onSubmit={save}
      aria-labelledby="org-locale"
      className="bg-card rounded-card flex flex-col gap-5 p-4 md:p-[26px]"
      noValidate
    >
      <div>
        <h2 id="org-locale" className="text-lg font-semibold">
          Currency and time zone
        </h2>
        <p className="text-mute mt-1 text-sm">
          How {settings.name} shows money and dates to everyone, in the app, PDFs and exports. The
          nightly scoring runs at 02:00 in this time zone.
        </p>
      </div>

      <div className="grid max-w-[720px] gap-4 md:grid-cols-2">
        <LocaleSelect
          label="Currency"
          name="currency"
          value={currency}
          options={settings.currencies}
          error={errors.currency}
          disabled={saving}
          onChange={(v) => {
            setCurrency(v);
            setConfirmed(false);
            setErrors(({ currency: _gone, ...rest }) => rest);
          }}
        />
        <LocaleSelect
          label="Time zone"
          name="timeZone"
          value={timeZone}
          options={settings.timeZones}
          error={errors.timeZone}
          disabled={saving}
          onChange={(v) => {
            setTimeZone(v);
            setErrors(({ timeZone: _gone, ...rest }) => rest);
          }}
        />
      </div>

      <p className="bg-main rounded-2xl px-4 py-3 text-sm" data-testid="locale-preview">
        Amounts show as <strong className="tabular-nums">{after.money(SAMPLE_MINOR)}</strong>{" "}
        (compact <strong className="tabular-nums">{after.moneyCompact(SAMPLE_MINOR * 10)}</strong>
        ), and a time as <strong className="tabular-nums">{after.dateTime(SAMPLE_AT)}</strong>.
      </p>

      {warn && (
        <div
          role="status"
          className={
            otherDecimals
              ? "bg-danger/10 text-danger flex max-w-[720px] items-start gap-2 rounded-2xl px-4 py-3 text-sm"
              : "bg-main flex max-w-[720px] flex-col gap-3 rounded-2xl px-4 py-3 text-sm"
          }
        >
          {otherDecimals ? (
            <>
              <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>
                {settings.currency} has {minorUnitDigits(settings.currency)} decimals and {currency}{" "}
                has {minorUnitDigits(currency)}. Amounts are already recorded, and they are not
                converted, so every one of them would change. Pick a currency with{" "}
                {minorUnitDigits(settings.currency)} decimals.
              </span>
            </>
          ) : (
            <>
              <span className="flex items-start gap-2">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                <span>
                  Amounts are not converted. A deal recorded as{" "}
                  <strong className="tabular-nums">{before.money(SAMPLE_MINOR)}</strong> will show
                  as <strong className="tabular-nums">{after.money(SAMPLE_MINOR)}</strong>. Change
                  the currency only if your amounts are already in {currency}, or you will update
                  them.
                </span>
              </span>
              <span className="flex items-center gap-2.5 font-medium">
                <KitCheckbox
                  id={confirmId}
                  checked={confirmed}
                  onChange={() => setConfirmed((c) => !c)}
                />
                <label htmlFor={confirmId}>
                  I understand amounts stay as they are and are shown in {currency}
                </label>
              </span>
            </>
          )}
        </div>
      )}

      <p className="text-mute flex items-start gap-1.5 text-xs">
        <Info aria-hidden className="mt-px size-3.5 shrink-0" />
        BalloCRM&apos;s own plan prices and invoices stay in Zambian kwacha.
      </p>

      <div>
        <AppButton
          type="submit"
          loading={saving}
          disabled={!changed || otherDecimals || (warn && !confirmed)}
        >
          Save
        </AppButton>
      </div>
    </form>
  );
}
