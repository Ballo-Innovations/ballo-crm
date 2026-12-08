# Security, RBAC, Audit & Data Protection

## Tenant isolation (ADR-005)

BalloCRM holds many organisations in one database. The rule: nothing one organisation does can
read or change another's data.

- **Scoping in one place.** Module code uses `tenantDb(user.organisationId)`
  (`src/lib/tenant-db.ts`), never plain `db`. It adds `organisationId` to the `where` of every
  read, update and delete, and stamps it on every create, including records created inside a
  parent write. A caller cannot widen the filter by naming another organisation. User lookups
  only see the organisation's own members.
- **Plain `db` only for platform lookups:** sign-in, sign-up, the organisation and membership
  tables, resolving an API key, slug or token to its organisation, and jobs that walk every
  organisation.
- **A write that skips the tenant client fails.** The `organisationId` column defaults to the
  session setting `app.organisation_id`, which the app never sets.
- **Another organisation's record does not exist** as far as a caller can tell: reads return
  null or an empty list, writes by id answer NOT_FOUND.
- **Session claims.** The JWT carries `uid`, `org`, `role` and `teamId`. They are copied from
  the membership at sign-in. Switching organisation rewrites the token on the server after
  reading the membership from the database; a request from the browser cannot choose its own
  claims. A token without `org` (from before multi-tenancy) is treated as signed out.
- **Who can open an organisation.** Only an active member. A deactivated membership or a
  suspended organisation cannot be opened, by sign-in, by switching or by API key. Someone with
  no organisation they can open cannot sign in.
- **A read-only organisation cannot write (E12-11).** Once its trial has ended and until it is
  ACTIVE, every create, update and delete is refused with FORBIDDEN, in one place for all
  callers: the tenant client (`src/lib/tenant-db.ts`) and `withAudit`, both asking the rule in
  `src/lib/organisation-access.ts`. Members still sign in, read and export (an export is still
  audited). API keys read but do not write; a signed webhook is answered 403 and stores
  nothing; the public enquiry form is closed; the nightly job skips the organisation. The same
  gate refuses every write of a suspended organisation.
- **API keys are per organisation.** A key acts with its owner's role and team in the key's
  organisation, and stops working when that membership is deactivated or the organisation is
  suspended. The hash is unique across the platform.
- **Public routes name the organisation explicitly:** `?org=<slug>` on the two webhooks (an
  unknown slug is answered 401, exactly like a bad signature, so slugs cannot be probed) and on
  `/enquiry` (404 for an unknown slug).
- **Sign-up** is public and rate-limited (5 an hour per caller, in memory). An email that
  already has an account is refused, so nobody can attach an organisation to someone else's
  account.
- **Invitations (E12-13).** `/invite/<token>` is public; the token (32 random bytes) is the
  secret and names the organisation, so nothing in the request can choose another one. Only its
  SHA-256 is stored, and it is redacted in the audit log. It works once, for 7 days; sending
  again replaces it; revoking deletes it. An email that already has an account must be signed
  in as that account to accept, and its name and password are never changed through a link; a
  session under another email is refused. The seat limit is checked when inviting and again,
  under a lock on the organisation, when accepting. Accepting is rate-limited (20 an hour per
  caller, in memory). Known gap: the email adapter writes each outgoing message to
  `IntegrationLog`, so the link is readable there by the organisation's own admins, as signing
  links are.
- **Webhook secrets are per organisation (E12-19).** The inbound email and BalloAds webhooks
  verify a call for `?org=<slug>` only with that organisation's secrets, so a secret of A never
  verifies a call for B. A slug-less BalloAds delivery receipt must be signed with the secret of
  the organisation that sent the message it names. An admin makes the secret in Settings >
  Integrations; it is shown once and never returned by any API or written to the audit log
  (the audit row keeps only which webhook and when).
  - **Encrypted, not hashed.** Checking an HMAC needs the secret itself, so a one-way hash (as
    for API keys and invitation tokens) cannot work. The secret is stored encrypted with
    AES-256-GCM under `WEBHOOK_ENCRYPTION_KEY` from the environment, with a fresh IV each time
    and the organisation id and webhook as authenticated data, so a value copied onto another
    organisation's row does not decrypt. A database dump alone does not reveal the secrets; the
    key lives only in the host `.env`. Losing or changing the key makes the stored secrets
    unreadable: those calls are refused until the admin rotates.
  - **Rotation** keeps the previous secret valid for 24 hours, or ends it at once when the admin
    says it leaked. Every secret accepted is checked, so the time taken does not show which.
  - **Migration path:** an organisation without its own secret is verified with the
    environment-wide `EMAIL_WEBHOOK_SECRET` or `BALLOADS_WEBHOOK_SECRET` until it makes one;
    from then on the environment-wide secret no longer counts for it. Blanking those variables
    once every organisation has its own retires them (runbook).
  - An unknown slug, a missing secret and a bad signature all answer the same 401.
- **Proof:** an `isolation.int.test.ts` in each module, and `src/lib/tenant-scope.test.ts`.
- **Platform admins (E12-14).** `User.platformAdmin` marks Ballo staff who run the platform. It
  is not a role and not in the session: every use reads it from the database. They open
  `/platform` and `/api/v1/platform/...`, which answer 404 to everyone else. The console is the
  only code that reads across organisations, and it reads only each organisation's own row and
  a member count. Its commands (suspend, reactivate, change plan, extend or end a trial, set
  active) are audited in the affected organisation's log with the platform admin as actor. The
  flag is given by the seed to the demo admin on local, dev and stage, never on prod, and
  otherwise only by `pnpm db:seed --platform-admin=<email>` run on the host.
- **A suspended organisation is closed everywhere.** Sign-in and switching skip it; a session
  opened before the suspension is treated as signed out on its next request (the status is read
  with the session, not trusted from the token); API keys answer 401; both webhooks answer 401
  exactly like a bad signature, including a BalloAds delivery receipt that names no slug; the
  enquiry form is a 404; and the write gate refuses anything that still gets through.
- **Not built:** Postgres row-level security as a second layer (E12-09).

## Roles & permissions

A role belongs to a membership, not to a person: the same user may be Admin in one organisation
and Rep in another. Everything in the table is inside the user's current organisation.

| Capability                 | ADMIN | MANAGER | REP       | MARKETING | LEGAL | READONLY |
| -------------------------- | ----- | ------- | --------- | --------- | ----- | -------- |
| View all accounts/opps     | ✓     | ✓ ¹     | team only | ✓         | ✓     | ✓        |
| Edit accounts/opps         | ✓     | ✓ ¹     | own       | –         | –     | –        |
| Log engagement             | ✓     | ✓       | ✓         | ✓         | –     | –        |
| ABM plans/playbooks        | ✓     | ✓       | –         | ✓         | –     | –        |
| Contracts create/send      | ✓     | ✓       | –         | –         | ✓     | –        |
| Dashboards: executive      | ✓     | ✓       | –         | ✓         | –     | ✓        |
| Audit log, users, API keys | ✓     | –       | –         | –         | –     | –        |
| Data export/erase          | ✓     | –       | –         | –         | –     | –        |

¹ Reporting lines (E18-02). A MANAGER who manages one or more teams (Settings, Teams) sees and
edits only records owned by themselves and by the members of those teams and of every team
nested below them; leads with no owner stay visible so they can be picked up. A MANAGER who
manages no team, and every organisation with no teams, keeps the full ✓. The set of people is
worked out on every request from the team tree (`reportIds` on the session user), so moving a
person between teams applies at once and never changes who owns their records. A REP's "team
only" is the one team they are a member of; a rep does not see teams nested below it.

Enforced server-side in `requireRole()` and row filters in `queries.ts`. UI hides what the role can't do, but never relies on hiding.

## Audit

- `withAudit()` wraps every mutating server action: actor, entity, id, action, before/after diff.
- Audit rows belong to an organisation and are only shown to its admins. A write with no actor
  (webhook, public form, nightly job, sign-up) passes `organisationId` to `withAudit`; an entry
  with neither an actor nor an organisation is an error.
- Exports and erasures are audited as `EXPORT` / `ERASE`.
- Audit page: filter by entity/actor/date; row expands to JSON diff.

## Data protection (Zambia Data Protection Act 2021 alignment: say "aligned", not "compliant")

- Consent flag on Account/Contact for marketing.
- Export: JSON bundle of an account's personal data.
- Erase: anonymise contact PII (name → "Erased", email/phone null), keep commercial records.
- Retention note in Admin → Data Protection page (policy text, configurable days).
- Passwords: bcrypt. Sessions: httpOnly cookies. API keys: hashed, shown once.
- Signing links: single-use tokens, IP + timestamp recorded.
- Password reset (self-service): `/forgot-password` always gives the same answer, so it never
  shows whether an account exists, and is rate-limited per email (3) and per caller (10) in 15
  minutes. Only people who can sign in get a link. The link carries a 32-byte token; only its
  SHA-256 is stored (`PasswordResetToken`), it works once and for 30 minutes, and using it
  closes every other open link for that person. The change is audited (`User` UPDATE, no actor).
  The email goes through the email adapter and is logged in `IntegrationLog` like any other.
- Invitation links: single-use tokens stored hashed, 7-day expiry.
- Record files (E15-06): stored in the object store under `org/<organisationId>/files/`; the
  allowed types and the 10 MB limit are one table in `src/modules/files/service.ts`, and a file
  is always served as the type its extension names (`nosniff`, always a download). Downloads go
  through `GET /files/{id}`, which checks the user can open the lead, deal or account the file
  is on; there is no public link. Uploads (`POST /files/upload`) and deletes are audited
  (`Attachment`). A lead's files move to its account on conversion; an account erase deletes
  the files on the account and its deals, and the export lists them.
- Proof material (E15-09): stored under `org/<organisationId>/materials/`; ADMIN, MANAGER and
  MARKETING add and retire it. Each send makes a `TrackedLink` with a random 12-character code;
  `GET /m/{code}` is public by design (the material is made for buyers), resolves the code on
  the platform client and reads the item through `tenantDb` for the code's organisation.
  Retired items still open from links already sent.

## Checklist before demo

- [ ] No secrets in repo (`.env.example` only)
- [ ] All routes behind auth except `/sign/*`, `/quote/*` (E15-04, token hashed at rest), `/m/*` (E15-09, proof material a rep sent; 12-character random code), `/invite/*`, `/openapi.json`, webhooks (HMAC), `/signup`, `/pricing`, `/enquiry`, `/api/v1/health`
- [ ] Every module's `isolation.int.test.ts` is green
- [ ] Rate-limit public routes (simple in-memory)
- [ ] CSP headers via `next.config`
