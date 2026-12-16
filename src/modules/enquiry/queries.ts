// enquiry module - reads for the public enquiry page and its submit: one organisation's name,
// response time, opening hours, connected WhatsApp number, words and whether its website form is
// on. Everything through the tenant client of the organisation the slug named (ADR-005).

import "server-only";

import type { Serves } from "@prisma/client";

import { getOrganisationLocale } from "@/lib/organisation";
import type { OrganisationAccess } from "@/lib/organisation-access";
import { tenantDb } from "@/lib/tenant-db";
import { normalizePhone } from "@/modules/accounts/phone";
import { MAX_RESPONSE_MINUTES, MIN_RESPONSE_MINUTES } from "@/modules/inbox/service";
import { getIndustryView } from "@/modules/industry/queries";
import { listSectorOptions } from "@/modules/sectors/queries";
import type { SectorOption } from "@/modules/sectors/types";
import { readBotConfig } from "@/modules/whatsapp/bot";

import { enquiryWords, officeHoursOf } from "./service";
import type { EnquiryView, EnquiryWords, OfficeHours } from "./types";

/** The lead source whose switch in Settings, Lead sources turns the public form on and off. */
export const WEB_FORM_SOURCE = "web-form";

export type EnquirySettings = {
  name: string;
  /** False when an admin switched the website form off; an organisation with no row is on. */
  formOn: boolean;
  whatsapp: string | null;
  responseMinutes: number;
  hours: OfficeHours;
  hoursSet: boolean;
  timeZone: string;
  serves: Serves;
  words: EnquiryWords;
  sectors: SectorOption[];
};

/** The organisation's settings for its public form. */
export async function enquirySettings(organisationId: string): Promise<EnquirySettings> {
  const db = tenantDb(organisationId);
  const [org, source, number, industry, locale, sectors] = await Promise.all([
    db.organisation.findUnique({
      where: { id: organisationId },
      select: { name: true, inboxResponseMinutes: true, whatsappBot: true },
    }),
    db.leadSource.findFirst({ where: { key: WEB_FORM_SOURCE }, select: { enabled: true } }),
    // The number messages go out from (Embedded Signup), the latest one connected.
    db.channelConnection.findFirst({
      where: {
        provider: "WHATSAPP",
        status: "CONNECTED",
        phoneNumberId: { not: null },
        displayPhoneNumber: { not: null },
      },
      orderBy: { updatedAt: "desc" },
      select: { displayPhoneNumber: true },
    }),
    getIndustryView(organisationId),
    getOrganisationLocale(organisationId),
    listSectorOptions(db),
  ]);
  const { hours, set } = officeHoursOf(readBotConfig(org?.whatsappBot).away);
  const minutes = org?.inboxResponseMinutes ?? 60;
  return {
    name: org?.name ?? "",
    formOn: source?.enabled ?? true,
    // As E.164 for the wa.me link; a number WhatsApp shows in a form we cannot read is left out.
    whatsapp: number?.displayPhoneNumber ? normalizePhone(number.displayPhoneNumber) : null,
    responseMinutes: Math.min(Math.max(minutes, MIN_RESPONSE_MINUTES), MAX_RESPONSE_MINUTES),
    hours,
    hoursSet: set,
    timeZone: locale.timeZone,
    serves: industry.serves,
    words: enquiryWords({
      pack: industry.pack,
      serves: industry.serves,
      pipeline: industry.vocabulary.nouns.pipeline.one,
      contact: industry.vocabulary.nouns.contact.one,
    }),
    sectors,
  };
}

/**
 * What the page shows. `organisation` is the one the slug named, or BalloCRM's own for the sales
 * form (`platform`); null when even that one does not exist yet, which still shows a form.
 */
export async function getEnquiryView(
  organisation: { id: string; access: OrganisationAccess } | null,
  opts: { platform: boolean; now?: Date },
): Promise<EnquiryView> {
  const now = (opts.now ?? new Date()).toISOString();
  if (!organisation) {
    return {
      name: "BalloCRM",
      platform: true,
      closed: false,
      whatsapp: null,
      responseMinutes: 60,
      hours: officeHoursOf(null).hours,
      hoursSet: false,
      timeZone: "Africa/Lusaka",
      words: enquiryWords({ pack: "b2b", serves: "ORGANISATIONS", pipeline: "", contact: "" }),
      now,
    };
  }
  const s = await enquirySettings(organisation.id);
  return {
    name: opts.platform ? "BalloCRM" : s.name,
    platform: opts.platform,
    closed: organisation.access !== "FULL" || !s.formOn,
    whatsapp: s.whatsapp,
    responseMinutes: s.responseMinutes,
    hours: s.hours,
    hoursSet: s.hoursSet,
    timeZone: s.timeZone,
    words: s.words,
    now,
  };
}
