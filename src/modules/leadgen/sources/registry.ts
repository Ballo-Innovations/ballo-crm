// leadgen module - the lead source registry (E13-04): every source of the lead engine spec,
// section 3, in that order. The single source of truth for a source's channel, mode, plan and
// review-first rule. Each entry is its folder's `source`: a source ticket edits its own folder
// only, never this list. Pure and client-safe.

import { source as api } from "./api/index";
import { source as calendar } from "./calendar/index";
import { source as chatWidget } from "./chat-widget/index";
import { source as csvImport } from "./csv-import/index";
import { source as directories } from "./directories/index";
import { source as email } from "./email/index";
import { source as engagement } from "./engagement/index";
import { source as events } from "./events/index";
import { source as expansion } from "./expansion/index";
import { source as facebookMessenger } from "./facebook-messenger/index";
import { source as googleAdsLeads } from "./google-ads-leads/index";
import { source as instagramDm } from "./instagram-dm/index";
import { source as intent } from "./intent/index";
import { source as jobPostings } from "./job-postings/index";
import { source as linkedinCompanies } from "./linkedin-companies/index";
import { source as linkedinLeadForms } from "./linkedin-lead-forms/index";
import { source as lookalikes } from "./lookalikes/index";
import { source as mailbox } from "./mailbox/index";
import { source as metaComments } from "./meta-comments/index";
import { source as metaLeadAds } from "./meta-lead-ads/index";
import { source as news } from "./news/index";
import { source as prospecting } from "./prospecting/index";
import { source as referral } from "./referral/index";
import { source as registry } from "./registry/index";
import { source as regulator } from "./regulator/index";
import { source as renewals } from "./renewals/index";
import { source as sms } from "./sms/index";
import { source as telephony } from "./telephony/index";
import { source as tenders } from "./tenders/index";
import { source as tiktokLeads } from "./tiktok-leads/index";
import { source as watchedPages } from "./watched-pages/index";
import { source as webForm } from "./web-form/index";
import { source as whatsapp } from "./whatsapp/index";
import { source as winback } from "./winback/index";
import { source as xSource } from "./x/index";
import type { AnySourceDefinition } from "./types/index";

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
