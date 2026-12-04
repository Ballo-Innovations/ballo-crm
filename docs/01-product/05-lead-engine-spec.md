# Lead Engine Spec (E13)

Leads arrive on their own instead of being typed in. Every source, from a WhatsApp message to a
tender notice found on the web, goes through **one pipeline** and ends up either as a lead a rep
works (**New**) or as a suggestion a person reviews first (**Suggested**). Tickets:
`docs/04-delivery/03-tickets.csv`, epic E13 (Switchboard BALL-82 to BALL-140). Multi-tenancy:
ADR-005; everything here is per organisation.

Goals served: G1 (leads come in without asking anyone), G5 (signals about customers and the
market), G6 (one intake for every channel, one log), G7 (renewal, expansion and new-market
revenue).

## 1. The pipeline

```
source ──> intake item ──> dedupe ──> triage ──> enrich ──> score ──> assign ──> Suggested or New
 (E13-04,    (IntakeItem)    (E13-03)   (E13-28)  (E13-29,   (E13-30)   (E13-18)    (E13-03, E13-08)
  E13-05)                                          E13-32,
                                                   E13-39)
```

1. **Source.** A source produces intake items. It is one of three modes: **webhook** (a provider
   calls us: WhatsApp, Meta, LinkedIn, ads), **poll** (we fetch on a schedule: tenders, news,
   search), **internal** (we read our own data: renewals, expansion, win-back, engagement).
2. **Intake item.** The one shape every source hands to `ingestLead` (E9-09, extended by E13-03):
   channel, `channelRef` (the provider's id, so a retry is not a new lead), kind, source key,
   campaign, contact fields, message, confidence, evidence, account and contract when known.
3. **Do-not-contact check** (E13-46). A match on email, phone, domain or channel id stops here:
   no lead, no reply, counted on the run.
4. **Dedupe** (E13-03), inside the organisation only:
   - the same channel and `channelRef` seen before is a duplicate;
   - a sender who is already a contact gets an engagement event on their account, not a lead;
   - a sender with an open lead, or any of their channel identities on one, joins that lead;
   - the same company and kind within 30 days is merged and its evidence appended;
   - a company that matches an account (website domain or normalised name) is linked to it.
5. **Triage** (E13-28). Inbound messages only: sales enquiry, support, supplier offer, job seeker
   or spam. Only sales enquiries carry on; the rest are saved as Rejected with the label as the
   reason, so nothing is lost.
6. **Enrich** (E13-29, E13-32, E13-39). Each enricher fills only empty fields and records where
   every value came from (page and quote). A rep's own entry is never overwritten.
7. **Score** (E13-30). A fit score from 0 to 100 and a grade, from the weights in section 6.
8. **Assign** (E13-18). An owner from the rules table; an SLA clock for the first response.
9. **Suggested or New.** Suggested when the source is review-first or the confidence is under the
   source's threshold; New otherwise. Suggested leads wait in the review queue on `/leads`
   (E13-08) and stay out of every count, dashboard and search until accepted.

A step that fails or times out is logged and skipped; the lead is still saved. No step ever
blocks a webhook's answer.

## 2. Words used

| Word             | Meaning                                                                                         |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| Lead kind        | `NEW_BUSINESS`, `RENEWAL`, `EXPANSION` or `WINBACK`. The last three sit on an existing account. |
| Suggested        | A lead nobody has accepted yet. Not counted anywhere until accepted.                            |
| Rejected         | Turned down by a person or by triage, with a reason. Deleted after the retention period.        |
| Review-first     | A source whose leads are always Suggested, whatever their confidence.                           |
| Confidence       | 0 to 100: how sure the source is that this is a real, relevant lead (section 4).                |
| Evidence         | A link, title, quoted snippet and date that shows why the lead exists (section 5).              |
| Fit score, grade | How well the lead matches the organisation's lead profile (section 6).                          |
| Lead profile     | What the organisation sells, to whom and where (E13-45). Every search and score reads it.       |

## 3. Sources

One row per source key. The key names the folder `src/modules/leadgen/sources/<key>/`, which
holds the source, its `fixtures/` and its tests (E13-04).

| Key                   | Channel    | Mode     | Ticket | Review-first | Plan   |
| --------------------- | ---------- | -------- | ------ | ------------ | ------ |
| `web-form`            | WEB_FORM   | webhook  | E9-09  | no           | all    |
| `email`               | EMAIL      | webhook  | E9-09  | no           | all    |
| `sms`                 | SMS        | webhook  | E9-09  | no           | all    |
| `api`                 | API        | webhook  | E9-09  | no           | Growth |
| `renewals`            | (internal) | internal | E13-17 | no           | all    |
| `expansion`           | (internal) | internal | E13-40 | no           | all    |
| `winback`             | (internal) | internal | E13-41 | yes          | all    |
| `engagement`          | (internal) | internal | E13-42 | no           | all    |
| `referral`            | REFERRAL   | webhook  | E13-19 | no           | all    |
| `events`              | EVENT      | webhook  | E13-20 | no           | all    |
| `csv-import`          | IMPORT     | poll     | E13-21 | yes          | all    |
| `chat-widget`         | CHAT       | webhook  | E13-24 | no           | all    |
| `whatsapp`            | WHATSAPP   | webhook  | E13-10 | no           | Growth |
| `facebook-messenger`  | FACEBOOK   | webhook  | E13-11 | no           | Growth |
| `instagram-dm`        | INSTAGRAM  | webhook  | E13-11 | no           | Growth |
| `meta-lead-ads`       | ADS        | webhook  | E13-12 | no           | Growth |
| `meta-comments`       | FACEBOOK   | webhook  | E13-13 | yes          | Growth |
| `linkedin-lead-forms` | LINKEDIN   | poll     | E13-14 | no           | Growth |
| `linkedin-companies`  | LINKEDIN   | poll     | E13-15 | yes          | Growth |
| `telephony`           | PHONE      | webhook  | E13-23 | no           | Growth |
| `calendar`            | CALENDAR   | poll     | E13-22 | yes          | Growth |
| `mailbox`             | EMAIL      | poll     | E13-22 | yes          | Growth |
| `x`                   | X          | poll     | E13-25 | yes          | Growth |
| `tiktok-leads`        | TIKTOK     | webhook  | E13-26 | no           | Growth |
| `google-ads-leads`    | ADS        | webhook  | E13-27 | no           | Growth |
| `tenders`             | TENDER     | poll     | E13-31 | yes          | Growth |
| `prospecting`         | WEB        | poll     | E13-33 | yes          | Growth |
| `lookalikes`          | WEB        | poll     | E13-34 | yes          | Growth |
| `news`                | NEWS       | poll     | E13-35 | yes          | Growth |
| `regulator`           | REGISTRY   | poll     | E13-36 | yes          | Growth |
| `registry`            | REGISTRY   | poll     | E13-36 | yes          | Growth |
| `directories`         | WEB        | poll     | E13-37 | yes          | Growth |
| `job-postings`        | SIGNAL     | poll     | E13-37 | yes          | Growth |
| `watched-pages`       | SIGNAL     | poll     | E13-38 | yes          | Growth |
| `intent`              | SIGNAL     | poll     | E13-43 | yes          | Growth |

"Growth" means Growth and Enterprise. A source the organisation's plan does not include does not
run and shows which plan it needs (E13-09).

**Renewal and expansion do not duplicate what exists.** A renewal lead links to the 90/60/30
insight E7-06 raises for the contract, and an expansion lead links to the recommendation the
recommender (E5) already holds, instead of a second reminder appearing.

## 4. Confidence

Each source states the confidence of every item from this table, in code, not in prose:

| Signal                                                  | Points |
| ------------------------------------------------------- | ------ |
| The person contacted us (message, form, call, referral) | 60     |
| Internal signal from our own data (renewal, usage)      | 60     |
| A named organisation in the evidence                    | 15     |
| A named person with a business email or phone           | 10     |
| Evidence dated within the source's window               | 10     |
| A buying signal from the lead profile's signal list     | 10     |
| Matches the profile's sectors or regions                | 10     |
| Anonymous or no organisation named                      | -30    |

Clamped to 0 to 100. Each source has a **threshold** (default 70, set per organisation on the
Lead sources page): an item under it is Suggested even when the source is not review-first.

## 5. Evidence

- Every lead from a poll or AI source has at least one evidence row: URL, title, a quoted
  snippet of at most 500 characters taken word for word from the page, and the date it was seen.
- A value an AI step extracted is kept only when it appears in its source text (E13-06,
  `acceptExtraction`), and its quote is stored with it.
- A lead keeps at most 20 evidence rows; the same URL is stored once.
- The review queue shows the first quote; the drawer shows them all, with links.

## 6. Fit score (E13-30)

A weights table in code. The organisation can adjust the weights; these are the defaults. Each
factor scores against the organisation's lead profile, never constants.

| Factor                                              | Points                                      |
| --------------------------------------------------- | ------------------------------------------- |
| Sector is one the profile sells to                  | 25                                          |
| Town or region is one the profile serves            | 15                                          |
| Size band is one the profile sells to               | 10                                          |
| Kind                                                | RENEWAL 20, EXPANSION 15, WINBACK 10, NEW 0 |
| Source reliability                                  | 0 to 10 (confidence / 10, rounded down)     |
| A named contact                                     | 5                                           |
| Both email and phone                                | 5                                           |
| Evidence strength (rows with quotes, max 2 counted) | 5 each, at most 10                          |
| Excluded sector or a listed competitor              | the whole score is 0                        |

Sum, clamped to 0 to 100. **Grade:** 80 and above Platinum, 60 to 79 Gold, 40 to 59 Silver,
below 40 Bronze. The factors and their points are stored on the lead and shown in the drawer.

**Worked example 1 (a unit test).** Lead profile sells to Banking and Mining in Lusaka and the
Copperbelt, size 50 to 500. A WhatsApp enquiry (confidence 85) from "Kitwe Copper Haulage",
sector Mining, town Kitwe, size 120, named contact with email and phone, no evidence rows, kind
NEW_BUSINESS: 25 + 15 + 10 + 0 + 8 + 5 + 5 + 0 = **68, Gold**.

**Worked example 2 (a unit test).** Same profile. A tender lead (confidence 75) from "Kafue Basin
Water Trust", sector Utilities (not in the profile), region Southern (not served), size unknown,
no named contact, two evidence rows, kind NEW_BUSINESS: 0 + 0 + 0 + 0 + 7 + 0 + 0 + 10 =
**17, Bronze**.

**Worked example 3 (a unit test).** A RENEWAL lead for an existing Banking account in Lusaka,
size 300, confidence 60, named contact with email and phone, one evidence row (the contract):
25 + 15 + 10 + 20 + 6 + 5 + 5 + 5 = **91, Platinum**.

## 7. Per organisation (ADR-005)

- Each organisation has its own sources, settings, thresholds, connected channel accounts,
  review queue, run history, lead profile and do-not-contact list. Nothing is read across
  organisations: lookalikes and prospecting use only the organisation's own accounts, leads and
  rejections, even as a signal.
- Source defaults are templates. The Zambian telecom set (public procurement portal, the
  communications regulator, the companies registry, Zambian towns, connectivity and data-centre
  keywords) is the **demo organisation's settings**, not code.
- A callback names its organisation by `?org=<slug>`, or, for a platform-wide app (Meta,
  LinkedIn, TikTok), by the account id in the payload looked up in `ChannelConnection`. An
  unknown slug or unconnected account is answered exactly like a bad signature.
- Public pages are fetched once and shared through the page cache (they hold nothing private);
  each organisation's match against them is separate, and one notice can make one lead in each
  organisation it matches.
- BalloCRM's own "talk to sales" leads go to the `PLATFORM_ORG_SLUG` organisation.

## 8. Plans and allowances

| Plan       | Sources                     | Web searches / day | Page fetches / day | AI calls / day |
| ---------- | --------------------------- | ------------------ | ------------------ | -------------- |
| Starter    | the "all" rows of section 3 | 0                  | 50                 | 0 (rules only) |
| Growth     | every source                | 50                 | 500                | 500            |
| Enterprise | every source                | 300                | 3,000              | 3,000          |

AI follows `planAllows(plan, "ai")`: below Growth every AI step uses its rules fallback. Use is
recorded per organisation on each source run (E13-04) and shown on the Lead sources page (E13-09).
**Cost decision for E12-10 (billing), approved by George on 2 December 2026:** search, Brutus and Meta conversation fees are
covered by the plan price up to these allowances; nothing is billed per use yet. The X API is not
enabled until its tier is approved.

## 9. Privacy (Data Protection Act 2021)

- **Company data first.** Personal data only when the person contacted us, or when it is a
  business contact printed on the organisation's own public pages. No guessed emails.
- **Provenance on every stored field:** where it came from and when.
- **Lawful basis on every lead:** asked us, public business listing, or existing customer.
- **robots.txt is obeyed** for every page fetch (E13-07).
- **Never** follower or subscriber lists, and **no scraping of LinkedIn, Facebook, Instagram, X
  or TikTok.** Those are reached only through their official APIs, for our own accounts and
  forms. The fetcher refuses their hosts.
- **Do-not-contact** list per organisation; STOP (and its Bemba and Nyanja forms) adds the person
  at once (E13-46).
- **Retention:** rejected leads, raw payloads, their messages and fetched page text are deleted
  after 90 days by default (E13-46). Export includes leads, evidence and messages; erase reaches
  all of them.

## 10. Fixtures and tests

- Every source keeps recorded payloads and pages under `sources/<key>/fixtures/`, using fictional
  organisations only (E10-08). With `INTEGRATION_MODE=mock` every source reads its fixtures, so
  the whole engine runs with the network off (TC-83).
- No live provider, search or Brutus call in any test. A fake Brutus with recorded replies is
  exported by E13-06 for the other tickets.
- Every ticket extends its module's `isolation.int.test.ts`: a second organisation cannot see,
  change or be matched against its data.

## 11. Decisions

| Decision                                            | Status                                                     |
| --------------------------------------------------- | ---------------------------------------------------------- |
| Web search provider                                 | Approved: Brave first, Google Programmable Search fallback |
| PDF text library                                    | Approved: pdfjs-dist                                       |
| Billing provider (E12-10)                           | Approved: Lipila                                           |
| Meta app (WhatsApp, Messenger, Instagram, Lead Ads) | Open: business verification and app review                 |
| LinkedIn API access                                 | Open: Marketing API and lead sync approval                 |
| X API tier                                          | Open: off until approved                                   |
| Mailbox and calendar connector                      | Open: Google and Microsoft OAuth, restricted scopes        |
| Brutus extraction task                              | Open: `crm-extract` in the Brutus repo if needed (E13-06)  |
| Cost of usage (section 8)                           | Approved: included up to the allowances                    |

## 12. Delivery order

Week 4 is 3 to 9 December 2026, week 5 is 10 to 16 December, week 6 is 17 to 23 December.

1. **Foundations (Dev A, week 4):** E13-01, E13-02, E13-03, E13-04, E13-05, E13-06, E13-45,
   E13-46, E13-08, E13-09. E13-07 is merged (#125).
2. **P0 sources and steps (week 5):** Dev B: E13-28, E13-29, E13-30, E13-31, E13-32, E13-33,
   E13-40. Dev C: E13-10, E13-11, E13-12, E13-17, E13-47.
3. **P1 (week 5):** E13-13, E13-14, E13-16, E13-18, E13-34, E13-35, E13-36, E13-41, E13-42,
   E13-44, E13-48.
4. **P2 (week 6):** the rest.
