# ADR-005: BalloCRM is a multi-tenant SaaS

**Status:** Accepted (2026-12-02). Replaces the "Out: multi-tenancy" line of the vision and the
PRD: the product was first built as a single-company install for Infratel (the hackathon brief);
it is now a platform any B2B sales team can sign up to.

**Context:** Every table held one company's data, the product catalogue and the pipeline stages
were fixed at build time, "Infratel" was written into the screens, and there was no way for a new
company to start. The owner's decisions for the SaaS: one email may belong to several
organisations; one host, with the organisation taken from the sign-in (no subdomains for now);
stages are configurable during onboarding; onboarding is helped by Brutus.

**Decision:**

1. **One database, one schema, an `organisationId` on every business table.** `Organisation` is
   the tenant. `User` is a person, platform-wide (unique email). `Membership` joins the two and
   holds what used to be on the user: `role`, `teamId`, `active`. `Invite` is for joining by
   an emailed link (E12-13): it holds a hash of a single-use token, an expiry and the role and
   team the person will get; accepting it creates the membership.
2. **Every module reads and writes through `tenantDb(organisationId)`** (`src/lib/tenant-db.ts`),
   a Prisma client extension. `src/lib/tenant-scope.ts` is the rule, as a pure function: reads,
   updates and deletes get `organisationId` in their `where`; creates are stamped with it,
   including records created inside a parent write; user lookups only see the organisation's
   members. Plain `db` is only for the places with no organisation yet: sign-in, sign-up,
   resolving a public key, slug or token to its organisation, and jobs that walk every
   organisation.
3. **A write that skips the tenant client fails loudly.** The `organisationId` column defaults to
   the session setting `app.organisation_id`, which the app never sets, so the insert errors
   instead of landing in the wrong organisation. (The seed and the e2e helpers do set it, for the
   demo organisation.)
   Since E21-18 the database holds the same line itself: every business table has a row-level
   security policy on `organisationId = current_setting('app.organisation_id', true)`, and
   `tenantDb` runs each call in a transaction that steps down to the `ballocrm_tenant` role
   (`SET LOCAL ROLE`) and names its organisation (`set_config(..., true)`), both gone when the
   transaction ends. That role cannot bypass the policies, so a query that lost its filter still
   returns one organisation's rows, and none when no organisation is named. Plain `db` keeps the
   app's own role, the tables' owner, which the policies do not hold. A migration that adds a
   business table ends with `SELECT ballocrm_enable_tenant_policy('"<Table>"');`.
4. **The session names one organisation.** The JWT carries `org`, `role` and `teamId` from the
   membership. Sign-in opens the organisation used last. Switching rewrites the token after
   reading the membership from the database (`src/auth.ts`); a request from the browser cannot
   choose its own claims. A suspended organisation or a deactivated membership cannot be opened.
5. **Requests with no session name their organisation explicitly.** API keys belong to an
   organisation and act with the owner's role there. Webhooks carry `?org=<slug>`
   (`/api/v1/webhooks/balloads`, `/api/v1/webhooks/email/inbound`) and answer an unknown slug
   exactly like a bad signature. A signed BalloAds delivery receipt without a slug goes to the
   organisation that sent the message it is about. The public lead form is `/enquiry?org=<slug>`; without `org` it
   is BalloCRM's own sales form, which writes to the organisation named by `PLATFORM_ORG_SLUG`.
   The nightly job runs once per organisation.
6. **Per-organisation configuration.** The product catalogue (`Product.code` is unique per
   organisation) and the pipeline stages (`PipelineStage`: each stage's stable key, name, win
   probability and position). Since E12-17 the stages are the organisation's own list: it adds,
   renames, re-weights, reorders and removes open stages (two to ten), and exactly one won and
   one lost stage always exist. The scoring rules and dashboards are written against stage
   position and probability, not stage names. A deal names its stage by key, through a foreign
   key on `(organisationId, stage)`, so it can only use a stage of its own organisation and a
   stage that holds deals cannot be deleted. Set at onboarding, and later in Settings, Pipeline
   stages.
7. **Sign-up, plans and trial.** `/signup` creates the person, their organisation (`TRIALING`,
   14 days) and an ADMIN membership. Plans are a table in code (`src/lib/plans.ts`): Starter
   K450 and Growth K950 per user per month, Enterprise on request. Enforced today: the seat
   limit, when adding or reactivating a member; wording by Brutus from Growth up (Starter gets
   the template, except the onboarding draft); API keys from Growth up.
8. **Onboarding with Brutus.** The admin describes the business; Brutus drafts the stage
   settings and a starter product list as JSON; `acceptSetupReply` holds the reply to the same
   schema a person's own entries must pass, and anything else falls back to the standard
   template. Nothing is saved until the admin confirms. The reply is cached per organisation.
9. **Existing data is kept.** The migration moves everything from the single-company install
   into one first organisation, "Infratel", and turns each user's role into a membership of it.
10. **Read-only and suspended organisations (E12-11).** What an organisation may do is one pure
    rule, `organisationAccess` in `src/lib/organisation-access.ts`: SUSPENDED when its status
    says so; otherwise FULL on Enterprise; an ACTIVE one is FULL with no `paidUntil` (made
    active by hand) and otherwise until `PAYMENT_GRACE_DAYS` (3) after `paidUntil`, READ_ONLY
    from then (E12-10); a trialing one is READ_ONLY from the moment `trialEndsAt` has passed. Two places ask it, so no mutating path has to remember to:
    the tenant client refuses every create, update and delete (`isGatedWrite`; reads always
    pass), and `withAudit` refuses an audited action before it runs, which also covers the few
    audited writes to the platform's own tables (memberships, the organisation's settings) and
    stops an action before it sends or stores anything. The refusal is `FORBIDDEN` with a
    message that says how to continue. Three tables stay writable, because the platform writes
    them while an organisation only reads: `AuditLog` (an export is audited), `IntegrationLog`
    and `AiArtifact` (the cache of Brutus replies); and `Payment` (E12-10), because paying is
    the way out of read-only. Billing's audited writes use `asBilling`, which lets a read-only
    organisation through and stops a suspended one; only the billing module may set it. The two reads that tidy up as they go
    (scoring a deal on first view, building an empty insights feed) skip the write instead of
    failing. Entry points with no session answer for themselves: a signed webhook gets 403 and
    stores nothing; the public enquiry form shows a notice in place of the fields; the nightly
    job skips the organisation. A unit test lists the only files allowed to import the plain
    `db` client, so a new write outside the tenant client cannot appear unnoticed.

**Why a column, not a schema or database per tenant:** one migration path, one connection pool,
cheap sign-up, and dashboards stay plain SQL. The cost is that isolation rests on every query
being scoped, which is why it is done in one place and proven by tests, not left to each query.

**Why not Postgres row-level security yet:** RLS needs the organisation set on the connection for
every query, which with Prisma means wrapping each one in a transaction and breaks the
interactive transactions the app uses. It remains the right second layer and is ticket E12-09.

**Consequences:**

- **The platform console (E12-14) is the one place that reads across organisations.**
  `src/modules/platform/` uses the plain `db` client on purpose, behind a `platformAdmin` check
  read from the database (NOT_FOUND for everyone else), and selects only the organisation's own
  row and a count of its members. Its commands change that row from outside the organisation
  and are audited inside it (`withAudit` with `asPlatform`, which only this module may set).
  `Organisation.suspendedFrom` remembers the status to give back on reactivating. A session of
  an organisation suspended after sign-in is closed by `getSessionUser`, which reads the status
  on every request; `getSessionIdentity` is the unchecked form, for the suspended notice and
  the console only.
- Each module has an `isolation.int.test.ts` that builds the same data in two organisations and
  shows one cannot read or change the other's. A new query or mutation extends it.
- Integration tests build their own organisation (`src/test/tenant.ts`).
- **Billing (E12-10).** An ADMIN pays in Settings, Billing, by mobile money through Lipila
  (`getAdapter('payments')`; the mock in mock mode). The rules are pure functions in
  `src/modules/billing/service.ts`:
  - The price is `seats x pricePerSeat` in ngwee for one calendar month, seats being the active
    members (at least one, at most the plan's limit). Enterprise is "talk to us".
  - The first payment starts the month when a running trial ends (no trial day is lost),
    otherwise now. A renewal starts where the paid month ends, also during the grace period.
  - Upgrading (a dearer plan while the month runs) starts now and credits the unused part of
    the current month (the part of the last paid month still ahead, never more than was paid),
    rounded down to whole kwacha, leaving at least K1 to pay. A cheaper
    plan is scheduled (`nextPlan`) and is what the renewal is for; nothing changes until the
    month ends. During a running trial the plan switches at once without paying.
  - A payment is PENDING until the provider confirms it: the payer approves on their phone. The
    Billing tab asks the provider every few seconds, and the provider's callback
    (`/api/v1/webhooks/lipila?org=<slug>`) triggers the same check; neither trusts anything
    but the provider's status answer to our own request, and the amount and currency must
    match ours. PENDING moves to PAID in one conditional update, so it confirms once however
    many checks and callbacks race; the organisation is then made ACTIVE on the plan paid for
    with `paidUntil` at the end of the month (never moved back), a patch that is safe to apply
    again, which repairs a confirmation cut short. FAILED or ABANDONED (not approved within 15
    minutes) changes nothing; an approval that arrives after abandoning still counts.
  - Once `paidUntil` plus 3 days has passed without a renewal the organisation is read-only,
    exactly like an ended trial, until it pays. The platform console's "activate" clears
    `paidUntil` for one billed by hand.
- Each organisation has its own currency and time zone (E12-16, `Organisation.currency` and
  `timeZone`, set in onboarding and Settings, Organisation): money is shown in its currency and
  never converted, dates in its zone, and the nightly job runs after 02:00 its own time.
  BalloCRM's own prices and payments stay in kwacha.
- Not built yet (E12 tickets): RLS. (Per-organisation webhook secrets were added by E12-19,
  sectors by E12-15, recommendation rules by E12-20 and free-form stages by E12-17.)
