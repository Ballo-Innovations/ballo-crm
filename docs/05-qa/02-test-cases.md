# Test Cases (manual acceptance). ✅ = pass, mark build + date.

## Auth & RBAC

- [x] TC-01 Login with each of 6 roles; nav shows only permitted modules - ✅ ad666ff 2026-12-02 (e2e)
- [x] TC-02 REP cannot open /admin (403) via URL - ✅ ad666ff 2026-12-02 (e2e)
- [x] TC-03 REP sees only own/team accounts in list and API - ✅ ad666ff 2026-12-02 (e2e + int)
- [x] TC-04 API key works with Bearer; revoked key returns 401 - ✅ ad666ff 2026-12-02 (int)

## Pipeline

- [x] TC-10 Create lead → convert to new account + opportunity → appears in QUALIFY, Bronze - ✅ ad666ff 2026-12-02 (manual)
- [x] TC-11 Drag card QUALIFY→PROPOSE: stage, probability, weighted column totals update; audit row created - ✅ ad666ff 2026-12-02 (e2e)
- [x] TC-12 Mark lost requires reason - ✅ ad666ff 2026-12-02 (manual + server schema)
- [x] TC-13 Kanban filters (owner, grade, sector) combine correctly - ✅ ad666ff 2026-12-02 (e2e)

## Scoring & grading

- [x] TC-20 Spec worked example seeded as "Zambezi Commercial Bank - DRaaS" (the Zanaco example, renamed in the seed) shows 58 / GOLD - ✅ ad666ff 2026-12-02 (unit + e2e)
- [x] TC-21 Add Technical buyer → score rises; drawer factor updates - ✅ ad666ff 2026-12-02 (e2e)
- [x] TC-22 Set budgetConfirmed + economic buyer engaged on ≥75 score → PLATINUM - ✅ ad666ff 2026-12-02 (unit + e2e)
- [x] TC-23 Opportunity with no activity >30d shows downgraded grade after nightly job (or manual run) - ✅ ad666ff 2026-12-02 (int)
- [x] TC-24 Score history sparkline shows ≥2 points after changes - ✅ ad666ff 2026-12-02 (e2e)
- [ ] TC-20 Spec worked example seeded as "Zambezi Commercial Bank - DRaaS" shows 58 / GOLD
- [ ] TC-21 Add Technical buyer → score rises; drawer factor updates
- [ ] TC-22 Set budgetConfirmed + economic buyer engaged on ≥75 score → PLATINUM
- [ ] TC-23 Opportunity with no activity >30d shows downgraded grade after nightly job (or manual run)
- [ ] TC-24 Score history sparkline shows ≥2 points after changes

## Engagement & ABM

- [x] TC-30 Log DC tour → account engagementScore +25 (cap 100) → linked opp score rises - ✅ ad666ff 2026-12-02 (int + e2e)
- [x] TC-31 Committee map shows roles and stance colours; blocker visible - ✅ ad666ff 2026-12-02 (e2e)
- [x] TC-32 Playbook task toggle persists after reload - ✅ ad666ff 2026-12-02 (manual)

## Recommender & insights

- [x] TC-40 Account with COLO and no DRAAS shows DRAAS recommendation with reasons - ✅ ad666ff 2026-12-02 (unit + e2e)
- [x] TC-41 Demo of DRAAS logged → probability +0.20 - ✅ ad666ff 2026-12-02 (unit)
- [x] TC-42 Create opportunity from recommendation → prefilled product/amount - ✅ ad666ff 2026-12-02 (e2e)
- [x] TC-43 With BRUTUS_API_KEY unset, narratives show template fallback (no error) - ✅ ad666ff 2026-12-02 (unit + e2e)
- [x] TC-44 Insights feed has ≥6 types; dismiss hides and persists - ✅ ad666ff 2026-12-02 (int + e2e)

## Dashboards & VSI

- [x] TC-50 Executive KPIs equal sums computed by SQL spot-check (ARR, weighted pipeline) - ✅ ad666ff 2026-12-02 (int)
- [x] TC-51 VSI rank movement arrows correct vs prior quarter - ✅ ad666ff 2026-12-02 (unit + e2e)
- [x] TC-52 Sector drilldown whitespace matrix marks owned ✓ and recommended ★ - ✅ ad666ff 2026-12-02 (e2e)
- [x] TC-53 Forecast chart commit ≤ best for every month - ✅ ad666ff 2026-12-02 (int)

## Contracts

- [x] TC-60 New contract from MSA template → merge fields render in preview - ✅ ad666ff 2026-12-02 (e2e)
- [x] TC-61 Generate PDF → downloadable from MinIO - ✅ ad666ff 2026-12-02 (e2e (local MinIO))
- [x] TC-62 Send → signer link opens unauthenticated; sign → status SIGNED; signed PDF has stamp - ✅ ad666ff 2026-12-02 (e2e (local MinIO + mock))
- [x] TC-63 Reused token rejected - ✅ ad666ff 2026-12-02 (e2e)
- [x] TC-64 Renewals page lists contracts ending within 90d; matching insight exists - ✅ ad666ff 2026-12-02 (int + e2e)

## Settings (CIMS admin)

- [x] TC-70 Audit log shows CREATE/UPDATE with before/after diff for TC-11 - ✅ ad666ff 2026-12-02 (e2e)
- [x] TC-71 Export account JSON contains contacts, opps, contracts - ✅ ad666ff 2026-12-02 (int)
- [x] TC-72 Erase anonymises contacts; audit ERASE row; commercial data intact - ✅ ad666ff 2026-12-02 (int)
- [x] TC-73 Integrations tab shows ERP push after marking opp WON (mock) - ✅ ad666ff 2026-12-02 (e2e (mock))
- [x] TC-74 Inbound email webhook (curl with HMAC) creates EMAIL_IN event on timeline - ✅ ad666ff 2026-12-02 (int)
- [x] TC-75 Submit the public /enquiry form; the lead appears on /leads as "Website form" with the message in its notes - ✅ ad666ff 2026-12-02 (manual)
- [x] TC-76 Inbound email (curl with HMAC) from an unknown sender creates an EMAIL lead; sending the same messageId again does not create a second one - ✅ ad666ff 2026-12-02 (manual curl)
- [x] TC-77 A BalloAds SMS reply from an unknown number creates an SMS lead with that phone - ✅ ad666ff 2026-12-02 (manual curl)
- [x] TC-78 POST /api/v1/leads/intake with an API key creates a lead; a second message from the same email is added to that lead, and one from an existing contact is logged on their account instead - ✅ ad666ff 2026-12-02 (manual curl)
- [ ] TC-70 Audit log shows CREATE/UPDATE with before/after diff for TC-11
- [ ] TC-71 Export account JSON contains contacts, opps, contracts
- [ ] TC-72 Erase anonymises contacts; audit ERASE row; commercial data intact
- [ ] TC-73 Integrations tab shows ERP push after marking opp WON (mock)
- [ ] TC-74 Inbound email webhook (curl with HMAC, to `/api/v1/webhooks/email/inbound?org=luangwa`) creates EMAIL_IN event on timeline
- [ ] TC-75 Submit the public /enquiry?org=luangwa form; the lead appears on /leads as "Website form" with the message in its notes
- [ ] TC-76 Inbound email (curl with HMAC) from an unknown sender creates an EMAIL lead; sending the same messageId again does not create a second one
- [ ] TC-77 A BalloAds SMS reply from an unknown number (webhook URL with ?org=luangwa) creates an SMS lead with that phone
- [ ] TC-78 POST /api/v1/leads/intake with an API key creates a lead; a second message from the same email is added to that lead, and one from an existing contact is logged on their account instead

## SaaS: organisations, sign-up and onboarding (ADR-005)

Run these on a seeded app. The demo organisation is "Luangwa Networks"; admin@compass.zm is
also an Admin of a second one, "Ballo".

- [ ] TC-90 Sign up at /signup with a new email and company: lands on /onboarding, signed in as Admin of the new organisation, with "Trial: 14 days left" in the shell and no data from any other organisation on any screen
- [ ] TC-91 Sign-up refusals: an email that already has an account says to sign in and creates nothing; a password under 10 characters, a missing name or company and a badly formed email each show a message under the field
- [ ] TC-92 Onboarding with Brutus: describe the business, review the drafted stages and products (labelled as suggested by Brutus, or the standard template when Brutus is unreachable), edit one stage name, confirm; the pipeline board shows the new stage names and the catalogue holds the products. Nothing is saved before confirming (leave at the review step, reload, the pipeline still has the standard stages)
- [ ] TC-93 "Skip for now" on onboarding: the app opens with the standard stages and an empty product catalogue, and /onboarding is not shown again
- [ ] TC-94 Stage settings rules: at the onboarding review step, two stages with the same name, fewer than two open stages, and a later stage with a lower win probability than an earlier one are each refused with a clear message
- [ ] TC-94a (E12-18) Settings > Pipeline stages as an Admin: the stages show with name and win probability, open stages in order and then won and lost; rename one and save: a confirmation says every open deal will be rescored, and the board shows the new name; two stages with the same name, an empty name, a later stage less likely to win than an earlier one and fewer than two open stages are each refused with the message next to the field; a stage that holds deals has its remove button locked and says how many deals hold it; a rep gets 403 opening /settings?tab=stages; no sideways scroll at 390px
- [ ] TC-94b (E12-17) Free-form stages as an Admin in Settings > Pipeline stages: add an open stage "Site survey" at 40% between Discover and Propose, save: the board shows it as a column in that place, a deal moved into it is rescored with 40%, the sales dashboard's stage table and funnel list it in order; rename it: the deal keeps its stage; move a stage up and down; remove a stage with no deals; removing a stage that holds a deal is refused with its count; won and lost can be renamed but not removed or moved; a second organisation never sees or can use the first one's stage
- [ ] TC-95 Organisation switching: as admin@compass.zm switch from Luangwa Networks to Ballo and back; the name in the shell, the accounts, deals and audit log change with it; a user with one organisation sees a label, not a switcher
- [ ] TC-96 Isolation by URL and API: copy the id of an account in Luangwa Networks, switch to another organisation and open that id by URL and through /api/v1/accounts/{id}: both answer not found; global search does not find it; an API key of one organisation never returns another's records
- [ ] TC-97 Seat limit: in an organisation on Starter with 5 active users, adding a sixth is refused with a message naming the plan; deactivate one user and it is allowed
- [ ] TC-98 Pricing: /pricing and the landing page's pricing section show Starter K450, Growth K950 and Enterprise "Talk to us"; "Start free trial" opens /signup with the plan chosen and "Talk to sales" opens /enquiry; no sideways scroll at 390px
- [ ] TC-99 Public entry points: /enquiry?org=luangwa creates a "Website form" lead in Luangwa Networks only; /enquiry with no org creates it in Ballo; /enquiry?org=nope is a 404; the inbound email webhook (curl with HMAC) without ?org= or with an unknown slug returns 401 and writes nothing
- [ ] TC-E12-19-1 Webhook secrets: as Admin in Settings > Integrations both webhooks show "Shared server secret" with their address (`?org=<slug>`) and header, and a call signed with the environment-wide secret is accepted; "Make secret" for Inbound email asks to confirm, then shows a `whsec_` secret once with Copy; a call signed with it is accepted and one signed with the environment-wide secret, or with another organisation's secret, gets 401 exactly like an unknown slug; after "I've stored it" and a reload the secret is nowhere on the page; "Rotate secret" with the box ticked shows a new secret and "The previous secret still works until ..." (24 hours), and both secrets are accepted; rotating again with the box unticked makes the replaced secret fail at once; the audit log shows the changes without any secret; no sideways scroll at 390px
- [ ] TC-E12-13-1 Invite by email: as Admin in Settings, Users & Roles choose "Invite by email", enter a new email, a team and the Manager role: a toast confirms, the email appears under "Pending invitations" with its role, team and "Link works until" date; an empty or badly formed email, an existing member and an email already invited each show a message by the field
- [ ] TC-E12-13-2 Accept as a new person: open the emailed link signed out: the page names the organisation, the email and the role; an empty name or a password under 10 characters is refused by the field; with both, the person lands on the dashboard of that organisation with the invited role; opening the link again says it has already been used
- [ ] TC-E12-13-3 Accept with an existing account: open a link sent to an email that already has an account: the page asks to sign in and shows no password field; after signing in the same page offers one "Join" button; the person lands in the inviting organisation, still belongs to their first one, and their name and password are unchanged
- [ ] TC-E12-13-4 Refused links and upkeep: a made-up link, an expired one and a revoked one each show a page saying so and no form; "Send again" emails a new link and the earlier one stops working; "Revoke" asks to confirm and removes the row; opening a link while signed in under another email says who it is for and offers to sign out; on a Starter organisation with 5 active users inviting is refused naming the plan, and a link accepted after the last seat went tells the person to ask their admin
- [ ] TC-148 (E12-11) End of the trial: sign up a company, then set its `trialEndsAt` to the past. Every app page shows the "free trial ended" banner (an admin gets "Talk to the BalloCRM team", which opens /enquiry; a rep is told to ask an admin); lists, drawers and the account export still work; adding a user, a lead or a product is refused with "The free trial has ended, so this organisation is read-only"; POST /api/v1/leads with its API key is 403 while GET is 200; the signed email webhook for its slug is 403 and creates nothing; /enquiry?org=<slug> shows "This form is not taking enquiries at the moment". Set its status to ACTIVE: the banner is gone and the same changes go through at once. An ACTIVE or Enterprise organisation with an old trial date is unaffected
- [ ] TC-149 (E12-14) Platform console: as admin@compass.zm open "Platform console" from the sidebar; /platform lists every organisation with plan, status, trial end, active members and created date. Open a signed-up company: change its plan, extend its trial by 7 days, end its trial (its users see the read-only banner), set it active (the banner goes), suspend it (its signed-in user sees "is suspended", its API key and its session get 401, its webhooks get 401, /enquiry?org=<slug> is a 404) and reactivate it. Its Settings audit log shows each change with the platform admin as actor. As any user without platformAdmin, /platform and /api/v1/platform/organisations are 404 and there is no link in the sidebar

## Lead engine (E13, docs/01-product/05-lead-engine-spec.md)

Run on a seeded app with `INTEGRATION_MODE=mock`, so every source reads its fixtures. The demo
organisation is Luangwa Networks; each case is repeated as a second organisation to show it sees none of it.

- [ ] TC-100 (E13-01) /docs: the lead engine spec lists every source key in section 3, and each has a folder under src/modules/leadgen/sources/ once E13-04 is merged
- [ ] TC-101 (E13-02) After `pnpm db:migrate` and `pnpm db:seed --reset`, existing leads open and convert as before (kind New business), and the new tables are empty except the seeded lead sources
- [ ] TC-102 (E13-03) POST /api/v1/leads/intake twice with the same email at a known account's domain: one lead, linked to that account and owned by its owner; a suggestion from a review-first source lands in Suggested, not in the leads count
- [ ] TC-103 (E13-04) Settings > Lead sources > Run now on the renewals source (or POST /api/v1/admin/lead-sources/renewals/run): the run log shows counts; running it again creates no new lead
- [ ] TC-104 (E13-05) Send a recorded WhatsApp payload with a valid signature to /api/v1/webhooks/leads/whatsapp?org=luangwa: one lead; the same payload again: no new lead; a bad signature or unknown org: 401 and nothing written
- [ ] TC-105 (E13-06) With BRUTUS_API_KEY unset, run a source that extracts fields: leads are still created from the rules fallback and nothing errors
- [ ] TC-106 (E13-07) fetchPage on a page whose robots.txt disallows it is refused and logged; a LinkedIn URL is refused; a PDF tender returns its text (unit and fixture-server tests)
- [ ] TC-107 (E13-08) On /leads open Suggested: each row shows source, confidence, grade and a quote; Accept makes it New with an owner, Reject asks for a reason, Merge joins another lead; a second organisation sees none of them
- [ ] TC-108 (E13-09) As Admin open Settings > Lead sources: turn a source off and on, set a wrong value in its settings (field error shown), Run now; a Rep cannot open the page
- [ ] TC-109 (E13-10) A WhatsApp message from an unknown number creates a WhatsApp lead with the conversation; a message from an existing contact lands on their account timeline
- [ ] TC-110 (E13-11) A Messenger and an Instagram DM from unknown senders each create a Suggested lead; a second message joins the same lead; our own replies create nothing
- [ ] TC-111 (E13-12) A Meta Lead Ads submission creates an Ads lead with the campaign and form names; resending the same leadgen id creates nothing
- [ ] TC-112 (E13-13) A Facebook comment asking for a price becomes a Suggested lead with the comment as evidence; a praise comment creates nothing; works with Brutus off
- [ ] TC-113 (E13-14) A LinkedIn Lead Gen Form response creates a LinkedIn lead with its campaign; an expired token marks the source as failing and creates nothing
- [ ] TC-114 (E13-15) Upload a Sales Navigator CSV export: rows become Suggested LinkedIn leads, rows with no company are listed as refused, a second upload of the same file creates nothing
- [ ] TC-115 (E13-16) A WhatsApp lead gets a first reply within a minute and the bot asks for company, town and service one at a time; a rep's reply stops the bot; STOP ends it
- [ ] TC-116 (E13-17) Run the renewals source on the seed: one Renewal lead per contract ending within 90 days, owned by the account owner and linked to the 90/60/30 insight; a second run adds nothing
- [ ] TC-117 (E13-18) A new lead in a region with a rule gets that rule's owner and a response due time; left untouched past it, the lead shows Overdue and the manager gets one insight
- [ ] TC-118 (E13-19) Create a referral link, submit the public form at 390px: a Referral lead with the partner as campaign; a turned-off link shows a plain message and creates nothing
- [ ] TC-119 (E13-20) Scan an event QR code and submit the phone form: an Event lead with the event as campaign; upload a webinar registration CSV: one lead per row with an email or phone
- [ ] TC-120 (E13-21) Drop a CSV in the import folder: rows become Suggested Import leads, the file moves to done with a result file; the same file again is skipped
- [ ] TC-121 (E13-22) With a user opted in, a meeting with an unknown external domain becomes a Suggested Calendar lead; free-mail and no-reply senders create nothing; opting out removes pending suggestions
- [ ] TC-122 (E13-23) A missed call from an unknown number creates a Phone lead; a call from a known contact is logged on their account; a withheld number creates nothing
- [ ] TC-123 (E13-24) Complete the marketing-site chat at 390px: a Chat lead with the transcript; an abandoned chat with no contact detail saves nothing
- [ ] TC-124 (E13-25) With the X source set up, a DM becomes an X lead and a keyword match becomes a Suggested lead with the post as evidence; with no credentials the source shows Not set up
- [ ] TC-125 (E13-26) A TikTok instant form submission creates a TikTok lead with campaign and form; a retry creates nothing
- [ ] TC-126 (E13-27) A Google Ads lead form webhook with the right key creates an Ads lead; a wrong key returns 401; Google's test lead is not shown on /leads
- [ ] TC-127 (E13-28) Send a support message and a job application through a message channel: both are Rejected with the label shown in the drawer; a sales enquiry becomes a lead; a manager can restore a Rejected one
- [ ] TC-128 (E13-29) A lead with a company email gets sector, town and website filled from the company's site, each with its source page; a rep's own entry is not overwritten
- [ ] TC-129 (E13-30) The three worked examples in the lead engine spec give 68 Gold, 17 Bronze and 91 Platinum; the drawer lists the factors and their points
- [ ] TC-130 (E13-31) Run the tenders source on its fixtures: matching open notices become Suggested Tender leads with closing date and reference; closed notices and repeats add nothing
- [ ] TC-131 (E13-32) Open a tender lead: the drawer shows scope, value in ZMW, closing date and eligibility read from the document, each with its quote; a scanned PDF shows 'document not read'
- [ ] TC-132 (E13-33) Run the prospecting source on its fixtures: Suggested Web leads with the page quote and a confidence; with the search key or Brutus off the run ends cleanly with no leads
- [ ] TC-133 (E13-34) The Intelligence page shows the computed customer profile; the lookalikes source suggests companies matching at least two traits, never existing accounts
- [ ] TC-134 (E13-35) Run the news source on fixtures: an expansion story about an unknown organisation becomes a Suggested News lead; one about a known account becomes an insight on it
- [ ] TC-135 (E13-36) Run the regulator and registry sources on fixtures: new licence holders and registrations in profile sectors become Suggested Registry leads; no director's details are stored
- [ ] TC-136 (E13-37) Run the directories and job-postings sources on fixtures: member organisations and hiring companies become Suggested leads with the list or posting as evidence
- [ ] TC-137 (E13-38) Watch a page on a lead, change the fixture page: a meaningful change adds evidence and notifies the owner once; a date-only change adds nothing
- [ ] TC-138 (E13-39) Enrich a lead: public team-page people in the profile's buyer roles are suggested with role and quote; accepting one makes them the lead's contact; nothing is guessed
- [ ] TC-139 (E13-40) Run the expansion source on the seed: subscriptions at 85% or more usage become Expansion leads linked to the recommendation; a second run adds nothing
- [ ] TC-140 (E13-41) Run the winback source on the seed: deals lost on timing past the cooldown and dormant accounts become Suggested Win-back leads; a do-not-contact account creates nothing
- [ ] TC-141 (E13-42) Log enough engagement on a contact with no open deal: the engagement source creates a lead on that account listing the events that counted
- [ ] TC-142 (E13-43) Run the intent source on fixtures: a forum post naming an organisation becomes a Suggested lead; a competitor outage report becomes an insight listing affected accounts
- [ ] TC-143 (E13-44) The Intelligence page lead sources section shows suggested, accepted, rejected, converted and pipeline value per source for a date range, matching /leads for the same filters
- [ ] TC-144 (E13-45) In onboarding, Brutus drafts the lead profile (or the template with Brutus off); nothing is saved until confirmed; editing it on Lead sources changes what the next prospecting run searches
- [ ] TC-145 (E13-46) Add an email to the do-not-contact list: a message from it creates no lead; a STOP reply adds the sender and gets one confirmation; rejected leads older than 90 days are gone after the nightly job
- [ ] TC-146 (E13-47) In a WhatsApp lead's drawer, reply as the owner: the message shows as sent; a failed send can be retried; outside the reply window the box explains why
- [ ] TC-147 (E13-48) A new GOLD lead alerts its owner in the bell at once; the 08:00 digest lists suggested leads waiting and overdue responses; alerts can be turned off in settings
- [ ] TC-148 (E12-20) As an admin of a new organisation with its own products, add a rule in Settings, Recommendations naming a product it lacks: refused; naming its own products: Account 360 shows that product with the rule's probability and reason; switched off, Account 360 says no rules are on; the demo organisation still shows DRAAS for a colocation customer

## Non-functional

- [x] TC-80 Dashboard, Kanban, Account 360 load <1.5s on full seed - ✅ ad666ff 2026-12-02 (manual, medians: dashboard 0.92s, Kanban 0.64s, Account 360 0.61s)
- [x] TC-81 All pages usable at 390px width - ✅ ad666ff 2026-12-02 (e2e mobile-390)
- [ ] TC-82 `docker compose up` from clean clone → seeded app in <5 min - not run: Docker Compose is not installed on the QA machine
- [x] TC-83 Full demo script runs with network disabled except app - ✅ ad666ff 2026-12-02 (manual walk with outside requests blocked + offline-demo e2e)

## QA pass E10-05 (build ad666ff, 2 Dec 2026)

Run on a local production build (`pnpm build`, standalone server) against PostgreSQL 16 with the
full demo seed (`pnpm db:seed --reset`), local MinIO and mock-integrations, and the
`.env.example` values. Brutus had no key, so every AI text used the template fallback.

| Suite                    | Result                                                    |
| ------------------------ | --------------------------------------------------------- |
| Unit (`pnpm test`)       | all pass                                                  |
| Integration (`test:int`) | 325 of 326 pass, see finding 1                            |
| E2E (`test:e2e`)         | all pass, desktop and mobile-390 (viewport skips only)    |
| Manual cases             | TC-10, 12, 32, 75, 76, 77, 78, 80, 83 pass; TC-82 not run |

P0 cases: all pass. No product bugs found in the bug bash.

Findings:

1. `executive.int.test.ts` "tour comparison" fails when the database clock is behind the test
   machine (here Docker's VM was 17 ms behind). Prisma stamps `occurredAt` with the host clock and
   the SQL compares it with the database's `NOW()`, so a tour created a few milliseconds earlier
   is still in the future to the database. Not an app bug. The test would be stable if it dated
   the tour a minute in the past; left for the developer to decide.
2. CI does not run MinIO or mock-integrations, so the contract send and sign path (TC-61 to
   TC-63) and the call, SMS and eSPF test (TC-73) are skipped there and were only proven
   locally.
3. TC-82 needs a machine with Docker Compose.
4. UX: the ABM account modal lists every deal's empty committee before the account plan, so the
   playbook is a long scroll down, mostly on a phone. "Generate from deal gaps" adds one task per
   gap per deal (18 for Zambezi Commercial Bank), which is a lot to read.
