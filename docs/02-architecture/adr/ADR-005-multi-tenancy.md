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
   organisation) and the pipeline stage settings (`PipelineStage`: each stage's name, win
   probability and whether it is used). The six stages themselves stay fixed, because the scoring
   rules and dashboards are written against them; an organisation renames them, re-weights them
   and switches off open stages it does not use (at least two stay): at onboarding, and later in
   Settings, Pipeline stages.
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
    says so; otherwise FULL when it is ACTIVE or on Enterprise; otherwise READ_ONLY from the
    moment `trialEndsAt` has passed. Two places ask it, so no mutating path has to remember to:
    the tenant client refuses every create, update and delete (`isGatedWrite`; reads always
    pass), and `withAudit` refuses an audited action before it runs, which also covers the few
    audited writes to the platform's own tables (memberships, the organisation's settings) and
    stops an action before it sends or stores anything. The refusal is `FORBIDDEN` with a
    message that says how to continue. Three tables stay writable, because the platform writes
    them while an organisation only reads: `AuditLog` (an export is audited), `IntegrationLog`
    and `AiArtifact` (the cache of Brutus replies). The two reads that tidy up as they go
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
- Not built yet (E12 tickets): billing and payment (until then an organisation leaves read-only
  by being made ACTIVE from the platform console), per-organisation sectors,
  currency and time zone (still the fixed list, kwacha and Lusaka time), free-form stages beyond
  the six, per-organisation webhook secrets and recommendation rules, and RLS.
