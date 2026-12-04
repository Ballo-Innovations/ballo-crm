# Product Requirements Document: Compass

BalloCRM (kit name: Compass) is a multi-tenant SaaS for any B2B sales team (ADR-005). Each
customer company is an **organisation**; everything in sections 1 to 4 is what one organisation
gets, with its data kept apart from every other organisation's. The product was first built for
Infratel, the first customer and design partner, as the iHub Hackathon 2026 Challenge 2 entry;
the coverage matrix in section 2 is that challenge's list and still defines the core product.
Section 6 holds the SaaS requirements.

## 1. Personas

| Persona                                  | Goal                                             | Primary screens                    |
| ---------------------------------------- | ------------------------------------------------ | ---------------------------------- |
| **Enterprise Account Manager (Mutale)**  | Hit quota; know which deals to push today        | Pipeline, Account 360, Insights    |
| **Head of Commercial (Chanda)**          | Forecast accurately; grow strategic accounts     | Executive dashboard, VSI, Forecast |
| **Marketing / ABM lead (Thandiwe)**      | Run account-based campaigns; track tours & demos | ABM, Engagement                    |
| **Legal / Contracts (Bwalya)**           | Generate, sign, store, renew contracts           | Contracts                          |
| **Admin / IT**                           | Control access, audit, integrate                 | CIMS Admin, Integrations           |
| **Founder or sales lead (new customer)** | Sign up, set the product up for their company    | Pricing, Sign-up, Onboarding       |

Goals, outcomes and metrics: [00-goals-and-success-metrics.md](00-goals-and-success-metrics.md).

## 2. Coverage matrix (Challenge 2 → feature → module → ticket epic)

| Challenge bullet                         | Feature                                                      | Module       | Epic |
| ---------------------------------------- | ------------------------------------------------------------ | ------------ | ---- |
| Lead management                          | Lead list, convert to account+opportunity                    | Pipeline     | E1   |
| Opportunity tracking                     | Opportunity CRUD, stages, activities                         | Pipeline     | E1   |
| Account management                       | Account 360 page                                             | Accounts     | E2   |
| Sales pipeline visualization             | Kanban by stage, weighted totals per column                  | Pipeline     | E1   |
| Forecast dashboards                      | Weighted forecast by month/quarter, commit vs best case      | Dashboards   | E6   |
| Conversion analytics                     | Stage-to-stage conversion funnel, win rate                   | Dashboards   | E6   |
| Enterprise account profiling             | Sector, size, ARR, products, health score                    | Accounts     | E2   |
| Customer lifecycle visibility            | Lifecycle stage (Prospect→Onboarding→Active→At-risk→Churned) | Accounts     | E2   |
| Decision maker tracking                  | Contacts with role, influence, stance                        | Accounts/ABM | E3   |
| Customer engagement history              | Unified timeline (emails, calls, events, notes)              | Accounts     | E2   |
| Strategic account mapping                | Tier 1/2/3 flag, account plan                                | ABM          | E3   |
| Buying committee tracking                | Committee map (Economic buyer, Champion, Technical, Blocker) | ABM          | E3   |
| Personalised account engagement          | Playbook tasks generated per account                         | ABM          | E3   |
| Opportunity scoring                      | Weighted score 0–100                                         | Intelligence | E4   |
| Revenue ranking by sector                | VSI table + chart                                            | VSI          | E6   |
| Top account identification               | Top-N accounts by ARR and growth                             | VSI          | E6   |
| Growth opportunity tracking              | Whitespace matrix (accounts × products)                      | VSI          | E5   |
| Revenue growth monitoring                | QoQ/YoY growth per sector                                    | VSI          | E6   |
| Sector performance analysis              | Sector drilldown                                             | VSI          | E6   |
| Lead vs pipeline separation              | Leads are a separate entity until qualified                  | Pipeline     | E1   |
| Deal qualification stages                | Qualify → Discover → Propose → Negotiate → Closed            | Pipeline     | E1   |
| Weighted pipeline scoring                | Amount × stage probability × score modifier                  | Intelligence | E4   |
| Maturity grading (Bronze…Platinum)       | Grade from score thresholds, explainable                     | Intelligence | E4   |
| Product recommendation engine            | Rules + whitespace → recommendations                         | Intelligence | E5   |
| Customer service usage analysis          | Subscriptions & usage per account                            | Accounts     | E2   |
| AI assisted opportunity ranking          | Ranked "Focus list" with LLM narrative                       | Insights     | E5   |
| Probability scoring for product adoption | % per recommendation                                         | Intelligence | E5   |
| DC tour / demo / event tracking          | Engagement events with type, attendees                       | Engagement   | E3   |
| Experiential engagement analytics        | Engagement → conversion correlation chart                    | Dashboards   | E6   |
| Digital contract generation              | Template → PDF with merge fields                             | Contracts    | E7   |
| Contract repository                      | Searchable list, versions, PDF storage                       | Contracts    | E7   |
| Renewal tracking                         | Renewal date, 90/60/30-day alerts                            | Contracts    | E7   |
| E-signature workflows                    | Draw-to-sign, signer order, status                           | Contracts    | E7   |
| PDF storage integration                  | S3-compatible (MinIO) object store                           | Contracts    | E7   |
| Centralized customer database            | Postgres, single Account aggregate                           | CIMS         | E8   |
| Single customer view                     | Account 360                                                  | Accounts     | E2   |
| API integration support                  | REST + OpenAPI + API keys                                    | CIMS         | E8   |
| Role based access controls               | Roles: Admin, Manager, Rep, Marketing, Legal, ReadOnly       | CIMS         | E8   |
| Audit logging                            | Every mutation logged with actor, before/after               | CIMS         | E8   |
| Data protection compliance               | Consent flag, data retention policy, export/delete           | CIMS         | E8   |
| Email integration                        | Inbound webhook → timeline; outbound via SMTP                | Integrations | E9   |
| SMS                                      | Adapter (BalloAds) - mock locally, BalloAds live             | Integrations | E9   |
| Telephone systems                        | Click-to-call adapter + call log - mock                      | Integrations | E9   |
| ERP systems                              | Adapter: push won deal → ERP order (mock)                    | Integrations | E9   |
| eSPF integration                         | Adapter contract + mock server                               | Integrations | E9   |
| API readiness                            | OpenAPI, webhooks out                                        | CIMS         | E8   |

## 3. User stories (priority P0 = must demo)

**P0**

- As a rep, I can see my pipeline as a Kanban with weighted value per column so I know where revenue sits.
- As a rep, I open an opportunity and see its score, grade, and _why_ (factor breakdown).
- As a rep, I see a ranked Focus List of the 5 opportunities to work today, with a one-line reason.
- As a head of commercial, I see the executive dashboard: forecast, VSI, top accounts, insights feed.
- As a marketer, I log a DC tour and see it raise the account's engagement score.
- As legal, I generate a contract PDF from a template, send for signature, and see it signed.
- As admin, I see the audit log of all changes and can assign roles.
- As anyone, I open an Account 360 and see profile, contacts/buying committee, subscriptions, timeline, contracts, recommendations.

**P1**

- Whitespace matrix; renewal alerts; conversion funnel; playbook tasks; API key management; data export/delete.

**P2**

- Outbound SMS mock; click-to-call mock; ERP push mock; eSPF mock.

## 4. Non-functional

- Page load < 1.5s on seeded data (~200 accounts, ~600 opportunities).
- Mobile-responsive (usable at 390px).
- All writes audited. All lists paginated/searchable.
- Works fully offline from docker-compose (LLM outputs cached).

## 5. Out of scope

Native apps, marketing automation, billing (taking payment for a plan; see 6.9).

Multi-tenancy was on this list for the hackathon. It is now in scope and built: section 6 and
`docs/02-architecture/adr/ADR-005-multi-tenancy.md`.

## 6. SaaS requirements (ADR-005, epic E12)

### 6.1 Organisations and memberships

- An organisation is one customer company. Every business record (account, contact, lead, deal,
  product, contract, engagement event, audit row, API key and the rest) belongs to exactly one.
- A user is a person, with one email across the platform. A membership joins a person to an
  organisation and holds their role, team and whether they are active there. One person may
  belong to several organisations with a different role in each.
- Nothing one organisation does can read or change another organisation's data.
- An admin adds users in Settings. An email that already has a BalloCRM account is added as a
  member and keeps its own name and password.
- An organisation has a status: trialing, active or suspended. Nobody can open a suspended
  organisation; a deactivated member cannot open the organisation they were deactivated in.

### 6.2 Sign-up and trial

- `/signup` is public. It takes a name, email, password (10 characters or more) and company
  name, and creates the person, their organisation and an Admin membership.
- The organisation starts on a 14-day trial, no card needed, on Starter or on Growth when the
  link asked for it (`/signup?plan=growth`). Enterprise is arranged with sales, never picked on
  the form.
- An email that already has an account is refused and told to sign in; that person adds another
  organisation from inside the app.
- Two companies with the same name get different slugs (`acme`, `acme-2`).
- Sign-up is rate-limited to 5 an hour per caller. After it the person is signed in and sent to
  onboarding.
- The trial days left are shown in the app.
- When the trial ends (E12-11): an organisation that is still trialing becomes read-only at the
  moment `trialEndsAt` passes (full use in the last second of day 14, read-only from the first
  second of day 15). Its members still sign in, read every screen and export; every change is
  refused with FORBIDDEN and a message that says how to continue. This holds for every way in:
  the app, API keys, webhooks, the public form and the nightly job.
- A banner on every app page says the trial has ended. Admins get the way to continue; other
  members are told to ask an admin. There is no payment screen yet (E12-10), so the way to
  continue is the BalloCRM team's own form, `/enquiry`.
- The organisation is fully usable again the moment its status is active. Today the platform
  console sets that (E12-14); a payment will, once billing is built. Active organisations and
  organisations on Enterprise are never made read-only by a trial date.

### 6.3 Plans and pricing

Prices are in Zambian kwacha, per user per month. One table in `src/lib/plans.ts` drives the
pricing page and the limits.

| Plan       | Price                 | Users     | Notes                                      |
| ---------- | --------------------- | --------- | ------------------------------------------ |
| Starter    | K450 per user a month | Up to 5   | The core CRM                               |
| Growth     | K950 per user a month | Up to 25  | Adds Brutus wording and API keys (see 6.9) |
| Enterprise | On request            | Unlimited | "Talk to sales" goes to the enquiry form   |

- The seat limit is enforced when an admin adds or reactivates a member: the sixth active user
  on Starter is refused with a message naming the plan, and allowed again once someone is
  deactivated.
- `/pricing` and the pricing section of the landing page are public and show the three plans, a
  comparison table and where each button goes.

### 6.4 Onboarding with Brutus

- An admin of an organisation that is not set up yet is sent to `/onboarding`.
- Step 1: the admin describes what the company sells and to whom (20 to 600 characters).
- Brutus drafts the stage settings and up to 12 starter products from that description. The
  draft is held to the same rules a person's own entries must pass; a reply that fails them, a
  timeout or a missing key gives the standard template instead. The draft is cached per
  organisation.
- Nothing is saved to the pipeline or the catalogue until the admin confirms. The admin can edit
  the draft first, or skip onboarding and keep the standard stages and an empty catalogue.
- Confirming twice does not duplicate products. Every step is audited. Admins only.

### 6.5 Organisation switching

- Sign-in opens the organisation the person used last.
- A person who belongs to several organisations switches between them from the app; the role
  and team change with the organisation.
- A signed-in person can set up another organisation of their own; they become its Admin and it
  starts its own trial and onboarding.
- Only organisations the person can open are offered: not a suspended one, and not one they
  were deactivated in.

### 6.6 Per-organisation pipeline stages

- Each organisation owns its pipeline (E12-17): an ordered list of open stages, then exactly
  one won stage and one lost stage. It starts with the standard list (Qualify, Discover,
  Propose, Negotiate, Closed won, Closed lost). The scoring and dashboards specs are written
  against stage position and win probability, not against these names (scoring spec, "Stages").
- An organisation adds open stages of its own, renames, re-weights and reorders them, and
  removes the ones it does not use. Won and lost can be renamed but never removed or moved;
  their win probabilities are fixed at 100% and 0%.
- A stage keeps its identity (its key) when it is renamed or moved, so deals and history follow
  it.
- Rules: every stage has a different name; at least two and at most ten open stages; an open
  stage's probability is between 1% and 99% and never goes down from one stage to the next; a
  stage that holds deals cannot be removed (move them first); a deal can only be put in a
  stage of its own organisation's list.
- Saving the list rescores every open deal, because the probabilities feed the score.
- The list is first saved through onboarding (Brutus may propose two to ten open stages of its
  own) and changed later in Settings, Pipeline stages (Admin only), with the same editor and the
  same rules. Each rule's message shows next to the field it is about; a stage that holds deals
  has its remove button locked and says how many deals hold it; saving asks for confirmation,
  because every open deal is rescored.
- Existing deals keep their stage when the list is introduced: the standard stages keep their
  keys, so no deal is rewritten.

### 6.7 Per-organisation product catalogue

- Each organisation has its own products. A product code is unique inside an organisation, so
  two organisations may use the same code.
- Subscriptions, whitespace and recommendations work from the organisation's own catalogue.
- The recommendation rules are the organisation's own too (E12-20): each rule names its own
  product codes, categories and sector keys. Settings, Recommendations lists them; an admin
  adds, edits and switches off a rule, and a rule naming anything the organisation does not
  have is refused. A new organisation starts with the rules it kept in onboarding (drafted by
  Brutus for its own products) or with none, and then sees no recommendations and is told why.
  A sector a rule names cannot be deleted, only archived; a rule whose product category has gone
  is flagged and recommends nothing until fixed (product codes never change and products cannot
  be deleted).

### 6.8 Public entry points

Requests with no signed-in user name their organisation explicitly:

- API keys belong to an organisation and act with the owner's role there.
- Webhooks carry `?org=<slug>`: `/api/v1/webhooks/balloads` and
  `/api/v1/webhooks/email/inbound`. An unknown slug is answered exactly like a bad signature.
- The public lead form is `/enquiry?org=<slug>`. Without `org` it is BalloCRM's own sales form
  and writes to the organisation named by `PLATFORM_ORG_SLUG`.
- The nightly job runs once per organisation that is neither suspended nor read-only.
- For an organisation that is read-only after its trial: a correctly signed webhook is answered
  403 and stores nothing (the sender's retries deliver it if the organisation is made active in
  time), and its enquiry form shows "This form is not taking enquiries at the moment" in place
  of the fields and stores nothing. BalloCRM's own form stays open.
- An invitation link is `/invite/<token>`: the token names the organisation (6.10).

### 6.10 Invitations by email (E12-13)

- An Admin invites an email from Settings, Users & Roles, with a role and an optional team. The
  person gets an email with a link that works once and for 7 days.
- Refused: an email that is already a member, an email that already holds an invitation in this
  organisation (send that one again instead), and any invitation while the plan has no free
  seat. If the email cannot be sent, nothing is saved.
- Opening the link: a new person sets their name and a password, is signed in and lands in the
  organisation. An email that already has a BalloCRM account signs in first, then accepts with
  one button; their name and password are not changed. Someone signed in under another email is
  told who the invitation is for and can sign out to continue.
- Accepting creates the membership with the invited role and team and marks the invitation
  used. The seat limit is checked again at that moment: invitations do not reserve seats, so
  when the last seat has gone the person is told to ask their admin, and the link keeps working
  until it expires.
- A link that is unknown, already used, expired, revoked or replaced by a newer one is refused
  with a page that says which. An invitation to a suspended organisation cannot be opened.
- Pending invitations are listed on the Users tab with their role, team and expiry. An Admin can
  send one again (a new link and a new 7 days; the old link stops working, and this is how an
  expired one is renewed) or revoke it (it is deleted).
- Inviting, sending again, revoking and accepting are audited in the organisation, the last one
  as the person who joined. Only a hash of the token is stored.
- Adding a user with a first password (6.3, E8-01) still works beside it.

### 6.9 Platform admin console (E12-14)

- Ballo staff whose user has `platformAdmin` open `/platform`, a console outside any
  organisation. It lists every organisation with its plan, status, trial end, active members
  (against the plan's seats) and created date, with a search by name or slug.
- From an organisation's detail they can: suspend it and reactivate it (it comes back with the
  status it had), change its plan, extend its trial by 7, 14 or 30 days (up to 90 through the
  API), end its trial now, and set it active. Only the commands that apply to its state are
  offered; suspending and ending a trial ask for confirmation. BalloCRM's own organisation
  (`PLATFORM_ORG_SLUG`) cannot be suspended.
- A suspended organisation cannot be opened by anyone or anything: sign-in and switching skip
  it, a session that was already open is closed on its next request, its API keys answer 401,
  its webhooks answer exactly like a bad signature (also a delivery receipt that names no slug),
  and its enquiry form is a 404.
- Every command is written to the affected organisation's audit log with the platform admin as
  the actor, so the organisation's own admin can see what was done and by whom.
- For anyone without `platformAdmin` the console does not exist: 404 by URL and by API
  (`/api/v1/platform/...`), and no link in the app. An API key is never enough; the console
  needs a signed-in platform admin.
- The console reads only what it shows: the organisation's own row and a count of members.
  Nothing from inside an organisation.
- The first platform admin: the seed makes `admin@compass.zm` one on local, dev and stage,
  never on prod. On prod it is named once by the host admin (runbook, "The first platform
  admin").

### 6.10 Not built yet

Each has a ticket in epic E12 (`docs/04-delivery/03-tickets.csv`):

- Billing and payment for a plan (out of scope for now).
- Postgres row-level security as a second layer of isolation (E12-09).
