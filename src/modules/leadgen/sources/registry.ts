// leadgen module - the lead source registry (E13-04): every source of the lead engine spec,
// section 3, in that order. The single source of truth for a source's channel, mode, plan and
// review-first rule. Each entry is its folder's `source`: a source ticket edits its own folder
// only, never this list. Pure and client-safe.

import { source as api } from "./api";
import { source as calendar } from "./calendar";
import { source as chatWidget } from "./chat-widget";
import { source as csvImport } from "./csv-import";
import { source as directories } from "./directories";
import { source as email } from "./email";
import { source as engagement } from "./engagement";
import { source as events } from "./events";
import { source as expansion } from "./expansion";
import { source as facebookMessenger } from "./facebook-messenger";
import { source as googleAdsLeads } from "./google-ads-leads";
import { source as instagramDm } from "./instagram-dm";
import { source as intent } from "./intent";
import { source as jobPostings } from "./job-postings";
import { source as linkedinCompanies } from "./linkedin-companies";
import { source as linkedinLeadForms } from "./linkedin-lead-forms";
import { source as lookalikes } from "./lookalikes";
import { source as mailbox } from "./mailbox";
import { source as metaComments } from "./meta-comments";
import { source as metaLeadAds } from "./meta-lead-ads";
import { source as news } from "./news";
import { source as prospecting } from "./prospecting";
import { source as referral } from "./referral";
import { source as registry } from "./registry";
import { source as regulator } from "./regulator";
import { source as renewals } from "./renewals";
import { source as sms } from "./sms";
import { source as telephony } from "./telephony";
import { source as tenders } from "./tenders";
import { source as tiktokLeads } from "./tiktok-leads";
import { source as watchedPages } from "./watched-pages";
import { source as webForm } from "./web-form";
import { source as whatsapp } from "./whatsapp";
import { source as winback } from "./winback";
import { source as xSource } from "./x";
import type { AnySourceDefinition } from "./types";

export const SOURCES: readonly AnySourceDefinition[] = [
  webForm,
  email,
  sms,
  api,
  renewals,
  expansion,
  winback,
  engagement,
  referral,
  events,
  csvImport,
  chatWidget,
  whatsapp,
  facebookMessenger,
  instagramDm,
  metaLeadAds,
  metaComments,
  linkedinLeadForms,
  linkedinCompanies,
  telephony,
  calendar,
  mailbox,
  xSource,
  tiktokLeads,
  googleAdsLeads,
  tenders,
  prospecting,
  lookalikes,
  news,
  regulator,
  registry,
  directories,
  jobPostings,
  watchedPages,
  intent,
];

const BY_KEY = new Map(SOURCES.map((s) => [s.key, s]));

/** Every source key, in spec order. */
export const SOURCE_KEYS: readonly string[] = SOURCES.map((s) => s.key);

/** The source with this key, or undefined for a key the engine does not know. */
export function sourceDefinition(key: string | null | undefined): AnySourceDefinition | undefined {
  return key ? BY_KEY.get(key) : undefined;
}
