# Test Cases (manual acceptance). ✅ = pass, mark build + date.

## Auth & RBAC

- [ ] TC-01 Login with each of 6 roles; nav shows only permitted modules
- [ ] TC-02 REP cannot open /admin (403) via URL
- [ ] TC-03 REP sees only own/team accounts in list and API
- [ ] TC-04 API key works with Bearer; revoked key returns 401

## Pipeline

- [ ] TC-10 Create lead → convert to new account + opportunity → appears in QUALIFY, Bronze
- [ ] TC-11 Drag card QUALIFY→PROPOSE: stage, probability, weighted column totals update; audit row created
- [ ] TC-12 Mark lost requires reason
- [ ] TC-13 Kanban filters (owner, grade, sector) combine correctly

## Scoring & grading

- [ ] TC-20 Spec worked example seeded as "Zambezi Commercial Bank - DRaaS" shows 58 / GOLD
- [ ] TC-21 Add Technical buyer → score rises; drawer factor updates
- [ ] TC-22 Set budgetConfirmed + economic buyer engaged on ≥75 score → PLATINUM
- [ ] TC-23 Opportunity with no activity >30d shows downgraded grade after nightly job (or manual run)
- [ ] TC-24 Score history sparkline shows ≥2 points after changes

## Engagement & ABM

- [ ] TC-30 Log DC tour → account engagementScore +25 (cap 100) → linked opp score rises
- [ ] TC-31 Committee map shows roles and stance colours; blocker visible
- [ ] TC-32 Playbook task toggle persists after reload

## Recommender & insights

- [ ] TC-40 Account with COLO and no DRAAS shows DRAAS recommendation with reasons
- [ ] TC-41 Demo of DRAAS logged → probability +0.20
- [ ] TC-42 Create opportunity from recommendation → prefilled product/amount
- [ ] TC-43 With BRUTUS_API_KEY unset, narratives show template fallback (no error)
- [ ] TC-44 Insights feed has ≥6 types; dismiss hides and persists

## Dashboards & VSI

- [ ] TC-50 Executive KPIs equal sums computed by SQL spot-check (ARR, weighted pipeline)
- [ ] TC-51 VSI rank movement arrows correct vs prior quarter
- [ ] TC-52 Sector drilldown whitespace matrix marks owned ✓ and recommended ★
- [ ] TC-53 Forecast chart commit ≤ best for every month

## Contracts

- [ ] TC-60 New contract from MSA template → merge fields render in preview
- [ ] TC-61 Generate PDF → downloadable from MinIO
- [ ] TC-62 Send → signer link opens unauthenticated; sign → status SIGNED; signed PDF has stamp
- [ ] TC-63 Reused token rejected
- [ ] TC-64 Renewals page lists contracts ending within 90d; matching insight exists

## Settings (CIMS admin)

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
- [ ] TC-93 "Skip for now" on onboarding: the app opens with the standard six stages and an empty product catalogue, and /onboarding is not shown again
- [ ] TC-94 Stage settings rules: at the onboarding review step, two stages with the same name, fewer than two open stages in use, and a later stage with a lower win probability than an earlier one are each refused with a clear message
- [ ] TC-95 Organisation switching: as admin@compass.zm switch from Luangwa Networks to Ballo and back; the name in the shell, the accounts, deals and audit log change with it; a user with one organisation sees a label, not a switcher
- [ ] TC-96 Isolation by URL and API: copy the id of an account in Luangwa Networks, switch to another organisation and open that id by URL and through /api/v1/accounts/{id}: both answer not found; global search does not find it; an API key of one organisation never returns another's records
- [ ] TC-97 Seat limit: in an organisation on Starter with 5 active users, adding a sixth is refused with a message naming the plan; deactivate one user and it is allowed
- [ ] TC-98 Pricing: /pricing and the landing page's pricing section show Starter K450, Growth K950 and Enterprise "Talk to us"; "Start free trial" opens /signup with the plan chosen and "Talk to sales" opens /enquiry; no sideways scroll at 390px
- [ ] TC-99 Public entry points: /enquiry?org=luangwa creates a "Website form" lead in Luangwa Networks only; /enquiry with no org creates it in Ballo; /enquiry?org=nope is a 404; the inbound email webhook (curl with HMAC) without ?org= or with an unknown slug returns 401 and writes nothing

## Non-functional

- [ ] TC-80 Dashboard, Kanban, Account 360 load <1.5s on full seed
- [ ] TC-81 All pages usable at 390px width
- [ ] TC-82 `docker compose up` from clean clone → seeded app in <5 min
- [ ] TC-83 Full demo script runs with network disabled except app
