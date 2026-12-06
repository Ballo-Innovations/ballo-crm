"use client";

import { createContext, useContext, useMemo } from "react";

import { DEFAULT_LOCALE, formatFor, type Formatter, type OrganisationLocale } from "@/lib/format";

const LocaleContext = createContext<Formatter>(formatFor(DEFAULT_LOCALE));

/**
 * The signed-in organisation's currency and time zone (E12-16) for client components. Loaded
 * once in the app layout. Outside it (the kit page, public pages) kwacha and Lusaka apply.
 */
export function OrganisationLocaleProvider({
  locale,
  children,
}: {
  locale: OrganisationLocale;
  children: React.ReactNode;
}) {
  const { currency, timeZone, unit } = locale;
  const one = unit?.one;
  const many = unit?.many;
  const value = useMemo(
    () => formatFor({ currency, timeZone, ...(one && many ? { unit: { one, many } } : {}) }),
    [currency, timeZone, one, many],
  );
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

/** Money in the organisation's currency and dates in its time zone: `useFormat().money(x)`. */
export function useFormat(): Formatter {
  return useContext(LocaleContext);
}
