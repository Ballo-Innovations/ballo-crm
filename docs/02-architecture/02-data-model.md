# Data Model

Full schema: `prisma/schema.prisma`. Entity relationship summary (every business table below
also belongs to one `ORGANISATION`; those lines are left out of the diagram to keep it readable):

```mermaid
erDiagram
  ORGANISATION ||--o{ MEMBERSHIP : has
  USER ||--o{ MEMBERSHIP : holds
  ORGANISATION ||--o{ INVITE : sends
  ORGANISATION ||--o{ PIPELINE_STAGE : configures
  ORGANISATION ||--o{ PRODUCT : sells
  ORGANISATION ||--o{ ACCOUNT : owns
  USER ||--o{ ACCOUNT : owns
  USER ||--o{ OPPORTUNITY : owns
  ACCOUNT ||--o{ CONTACT : has
  ACCOUNT ||--o{ OPPORTUNITY : has
  ACCOUNT ||--o{ SUBSCRIPTION : has
  ACCOUNT ||--o{ ENGAGEMENT_EVENT : has
  ACCOUNT ||--o{ CONTRACT : has
  ACCOUNT ||--o{ RECOMMENDATION : gets
  ACCOUNT ||--o| ACCOUNT_PLAN : has
  OPPORTUNITY ||--o{ COMMITTEE_MEMBER : has
  CONTACT ||--o{ COMMITTEE_MEMBER : is
  OPPORTUNITY ||--o{ SCORE_HISTORY : logs
  PRODUCT ||--o{ SUBSCRIPTION : sold_as
  CONTRACT_TEMPLATE ||--o{ CONTRACT : generates
  CONTRACT ||--o{ SIGNER : requires
  LEAD }o--|| ACCOUNT : converts_to
  USER ||--o{ AUDIT_LOG : acts
```

## Tenancy (ADR-005)

New tables:

| Table           | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Organisation`  | A customer company (the tenant): `name`, unique `slug`, `plan` (`STARTER`, `GROWTH`, `ENTERPRISE`), `status` (`TRIALING`, `ACTIVE`, `SUSPENDED`), `suspendedFrom` (the status it had when the platform suspended it, given back on reactivating), `trialEndsAt`, `paidUntil` (end of the last paid month, E12-10), `nextPlan` (a cheaper plan scheduled for the renewal), `industry` (its own description), `onboardedAt`, `currency` (ISO 4217, default `ZMW`: every amount it holds is minor units of it, never converted; E12-16), `timeZone` (IANA, default `Africa/Lusaka`: dates are shown in it and its nightly job runs after 02:00 in it) |
| `Membership`    | A user's place in one organisation: `role`, `teamId`, `active`. Unique per user and organisation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Invite`        | An emailed invitation to join (E12-13): `email`, `role`, `teamId`, `invitedById`, `expiresAt` (7 days), `acceptedAt`. `token` holds the SHA-256 of the link's token, never the token. Revoking deletes the row                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `PipelineStage` | One of an organisation's pipeline stages (E12-17): `key` (stable, never changes on rename), `name`, `probability`, `order` (position). Unique per organisation and key. Keys `CLOSED_WON` and `CLOSED_LOST` are the won and lost stages; every other row is an open stage                                                                                                                                                                                                                                                                                                                                                                          |

Changed tables:

- **`User`** is a person, platform-wide: `email` stays unique across the platform. `role`,
  `teamId` and `active` moved to `Membership`. New: `platformAdmin` (Ballo staff; no screen uses
  it yet) and `lastOrganisationId` (where the next sign-in lands).
- **Every business table has `organisationId`**, a required foreign key to `Organisation` with
  cascade delete: `Account`, `Contact`, `Lead`, `Opportunity`, `PipelineStage`,
  `CommitteeMember`, `ScoreHistory`, `Product`, `Subscription`, `EngagementEvent`,
  `AccountPlan`, `Recommendation`, `Insight`, `ContractTemplate`, `Contract`, `Signer`,
  `AuditLog`, `ApiKey`, `IntegrationLog`, `AiArtifact`.
- **The column's default is `current_setting('app.organisation_id')`.** The app never sets that
  session setting, so a write that does not go through `tenantDb` fails instead of landing in
  the wrong organisation. The seed and `e2e/db.ts` set it for the demo organisation.
- **Uniqueness is per organisation where it used to be global:** `Product` is unique on
  `(organisationId, code)`, and `Subscription` points at its product through
  `(organisationId, productCode)`; `Lead` is unique on `(organisationId, channel, channelRef)`;
  `PipelineStage` on `(organisationId, key)`. `ApiKey.hash`, `Organisation.slug`,
  `Invite.token` and `User.email` stay unique across the platform.
- **Migrations:** `20261202180000_multi_tenancy` adds the tables and columns and moves the
  existing single-company data into one first organisation, "Infratel", turning each user's
  role into a membership of it. `20261202181000_pipeline_stages` adds `PipelineStage`.
  `20261204100000_pipeline_stage_keys` (E12-17) makes it the organisation's own stage list:
  see "Pipeline stages" below.

## Pipeline stages (E12-17)

Migration `20261204100000_pipeline_stage_keys` turns the fixed `Stage` enum into each
organisation's own list, without rewriting a deal:

- `PipelineStage.stage` becomes `key` (text) and gains `order`; `enabled` is dropped. Every
  organisation gets a row for each standard stage it had no row for (a trigger on
  `Organisation` does the same for every new one), so the six standard keys always exist at
  first. A stage that was switched off is deleted unless a deal still sits in it.
- `Opportunity.stage` becomes text with the same values, and a foreign key on
  `(organisationId, stage)` to `PipelineStage (organisationId, key)`: a deal can only name a
  stage of its own organisation, and a stage that holds deals cannot be deleted (`NO ACTION`,
  so deleting a whole organisation still cascades). The column default stays `QUALIFY`; the app
  always sets the stage itself.
- Won and lost are the rows keyed `CLOSED_WON` and `CLOSED_LOST`; the app never deletes them.
- `StageChange.fromStage`/`toStage`, `ForecastSnapshotDeal.stage` and `DiscoveryGuide.stageKey`
  become text keys too, without a foreign key: history and guides outlive a removed stage. The
  migration runs after the ones that created those tables.
- The `Stage` enum is dropped. Code names a standard key through `DefaultStage`, and won and lost
  through `WON_STAGE` and `LOST_STAGE` (`src/modules/pipeline/types.ts`).

## Billing (E12-10)

| Table     | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Payment` | One attempt to pay for a month of a plan, and once `PAID` its invoice: `reference` (ours, unique across the platform, sent to the provider), `provider`, `providerRef`, `kind` (`NEW`, `RENEWAL`, `UPGRADE`), `plan`, `seats`, `pricePerSeat`, `credit`, `amount` (ngwee), `currency`, `method`, `network`, `accountMasked` (last three digits only), `periodStart`, `periodEnd`, `status` (`PENDING`, `PAID`, `FAILED`, `ABANDONED`), `failureReason`, `invoiceNumber` (unique per organisation), `requestedById`, `confirmedAt` |

`Payment` has `organisationId` with the ADR-005 default, so it is scoped by `tenantDb` and
covered by the row-level security of E12-09. It stays writable while the organisation is
read-only (paying is the way out). No card, PIN or wallet secret is stored. Migration
`20261203160000_billing_payments`.

## Recommendation rules (E12-20)

`RecommendationRule` holds one cross-sell rule of an organisation: `number` (unique per
organisation, never reused, shown as "Rule 3" and used as the engine's rule id), `has` (product
codes, all required), `hasCategory`, `sectors` (sector keys; empty means any), `minSites`,
`peerAdoptionAbove` (only with `recommend = "*"`), `recommend` (a product code or `*`),
`probability` (0.05 to 0.95), `reason` and `enabled`. Codes and keys are plain text checked by
the mutations against the organisation's own `Product` and `SectorOption` rows (arrays cannot
carry foreign keys); `sectorSettings` counts the rules naming each sector so one in use by a
rule cannot be deleted. The migration `20261203190000_recommendation_rules` copied the spec's six
rules to every organisation that had the products they name; new organisations start with none.

## Sectors (E12-15)

Sectors are each organisation's own list, not an enum. `SectorOption` holds one sector: `key`
(upper case, stable, unique per organisation), `name`, `order` and `archived`.

- `Account.sector` and `Lead.sector` hold the key, as text, with a composite foreign key
  `(organisationId, sector)` to `SectorOption(organisationId, key)`: a record can only name a
  sector of its own organisation, and a sector in use cannot be deleted (`NO ACTION`, so
  deleting the whole organisation still cascades). `LeadProfile.sectors` and `excludedSectors`
  are text arrays of keys.
- Renaming changes `name` only. The key never changes, so records, recommender rules that name a
  standard key, and links (`/forecast/vsi/education-health`, from `sectorSlug(key)`) keep working.
  Archived sectors are not offered for new records; the records that have one keep it, and it
  stays on the sales index while accounts use it.
- Every organisation starts with the standard eight (Banking, Mining, Telecoms, Government, NGO,
  Retail, Energy, Education & health), written by the `Organisation_default_sectors` trigger
  however the organisation is created. Onboarding can propose a different list.
- Migration `20261203140000_sector_options` creates the table, writes the standard list for every
  existing organisation, turns the enum columns into text keeping every value, adds the foreign
  keys and the trigger, and drops the `Sector` enum.

## Password reset

| Table                | What it holds                                                                                                                                             |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PasswordResetToken` | A self-service reset link: `userId`, unique `tokenHash` (SHA-256; the token itself is never stored), `expiresAt` (30 minutes), `usedAt`. Not tenant data. |

## Webhook secrets (E12-19)

Migration `20261203130000_webhook_secrets`. Tenant data: `organisationId` with the ADR-005
default.

| Table                | What it holds                                                                                                                                                                                                                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `WebhookSecret`      | An organisation's own signing secret for one inbound webhook: `kind` (`WebhookKind`: `EMAIL_INBOUND`, `BALLOADS`), unique per organisation and kind. `secret` and `previousSecret` are AES-256-GCM ciphertext under `WEBHOOK_ENCRYPTION_KEY` (never the secret in clear), `previousValidUntil` (end of the rotation overlap), `rotatedAt`, `createdAt` |
| `WebhookKind` (enum) | `EMAIL_INBOUND BALLOADS`                                                                                                                                                                                                                                                                                                                               |

No row means the organisation is still verified with the environment-wide secret.

## Lead engine (E13, `docs/01-product/05-lead-engine-spec.md`)

Added in one migration by E13-02, with a timestamp after `20261202181000_pipeline_stages`. Every
table below has `organisationId` and every unique key includes it, except where noted.

| Table / change      | What it holds                                                                                                                                                                                                                                                               |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Lead` (new fields) | `kind` (`LeadKind`), `sourceKey`, `campaign`, `confidence`, `fitScore`, `grade`, `fitFactors`, `triage`, `enrichment` (with provenance), `accountId`, `contractId`, `lawfulBasis`, `rejectedReason`, `reviewedById`, `reviewedAt`, `assignedAt`, `slaDueAt`, `firstTouchAt` |
| `LeadChannel`       | gains `WHATSAPP FACEBOOK INSTAGRAM LINKEDIN X TIKTOK ADS CHAT PHONE EVENT REFERRAL IMPORT CALENDAR TENDER WEB NEWS REGISTRY SIGNAL`                                                                                                                                         |
| `LeadStatus`        | gains `SUGGESTED` (not counted until accepted) and `REJECTED` (with a reason, deleted after the retention period)                                                                                                                                                           |
| `LeadKind` (enum)   | `NEW_BUSINESS RENEWAL EXPANSION WINBACK`                                                                                                                                                                                                                                    |
| `LeadEvidence`      | Why a lead exists: `url`, `title`, `snippet` (quoted, 500 characters at most), `kind`, `capturedAt`. At most 20 per lead                                                                                                                                                    |
| `LeadMessage`       | One message of a lead's conversation: `channel`, `direction`, `externalId` (unique per organisation and channel), `body`, `sentAt`, delivery `status`                                                                                                                       |
| `LeadIdentity`      | A person's id on one channel (email, phone, WhatsApp, Messenger, Instagram, X handle), linked to one lead or contact, so a later message on any of them joins the same lead                                                                                                 |
| `LeadSource`        | One organisation's settings for one source: `key` (unique per organisation), `enabled`, `intervalMinutes`, `threshold`, `config`, encrypted `secret`, `lastRunAt`, `lastStatus`                                                                                             |
| `LeadSourceRun`     | One run: counts fetched, created, merged, duplicate, suppressed and rejected; searches, fetches and AI calls used; `status`, `error`, timings                                                                                                                               |
| `ChannelConnection` | A connected channel account (WhatsApp number, Facebook Page, Instagram account, LinkedIn page, TikTok account): `provider`, `externalAccountId` (**unique per provider across the platform**, so a callback maps to one organisation), encrypted token, `status`            |
| `IntakeLink`        | A public referral, event or webinar link: `kind`, hashed `token` (unique across the platform), `label`, `ownerId`, `active`, `expiresAt`                                                                                                                                    |
| `WatchedPage`       | A page watched for a lead or account: `url`, `contentHash`, `lastCheckedAt`, `lastChangedAt`                                                                                                                                                                                |
| `LeadProfile`       | What the organisation sells, to whom and where: products, sectors, sizes, buyer roles, regions and towns, buying signals, search phrases, exclusions, example customers. One per organisation                                                                               |
| `DoNotContact`      | An email, phone, domain or channel id the organisation must not contact, with why and when                                                                                                                                                                                  |

Tokens and secrets are encrypted with `LEADGEN_ENCRYPTION_KEY`.

## Conversations and follow-up (E14)

Added in one migration by E14-01 (`20261203190000_follow_up`). Every table below has
`organisationId`.

| Table / change      | What it holds                                                                                                                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Task`              | Something to do by a time: `title`, `kind` (`CALL EMAIL MESSAGE MEETING TODO`), `note`, `dueAt`, `ownerId`, `doneAt`, `source` (`MANUAL AUTOMATION SEQUENCE`), on exactly one lead, deal or account (database check) |
| `Lead` (new fields) | `revisitAt` and `nurtureReason`, for a lead parked as `NURTURE`                                                                                                                                                      |
| `LeadStatus`        | gains `NURTURE`                                                                                                                                                                                                      |
| `MessageTemplate`   | A saved message with merge fields: `name` (unique per organisation), `channel` (`SMS EMAIL WHATSAPP`), `subject`, `body`, `stageKey`, `active`                                                                       |
| `Sequence`          | An ordered follow-up: `name` (unique per organisation), `description`, `active`                                                                                                                                      |
| `SequenceStep`      | One step: `order` (unique per sequence), `waitDays` (business days), `action` (`SEND_TEMPLATE CREATE_TASK`), `templateId`, `taskKind`, `taskTitle`                                                                   |
| `SequenceEnrolment` | One lead or contact in a sequence (database check: exactly one): `currentStep`, `status` (`ACTIVE PAUSED STOPPED DONE`), `stoppedReason`, `nextRunAt`                                                                |
| `SequenceEvent`     | What happened at a step (`SENT FAILED TASK_CREATED REPLIED STOPPED`), for the per-step counts                                                                                                                        |
| `AutomationRule`    | A "when this happens, do that" rule: `trigger`, `conditions`, `actions` (names from the tables in code), `enabled` (off by default)                                                                                  |
| `AutomationRun`     | One run of a rule on one record: `status` (`OK FAILED SKIPPED`), `error`, `at`                                                                                                                                       |
| `QueueSnooze`       | A My day item a person snoozed (`until`) or dismissed (`until` null), with a reason. Unique per organisation, user and item                                                                                          |
| `Membership`        | gains `notificationsOff`: the notification kinds this member switched off                                                                                                                                            |
| `NotificationKind`  | gains `MESSAGE_RECEIVED MESSAGE_FAILED TASK_DUE TASK_ASSIGNED`                                                                                                                                                       |

A record's next step is its earliest open task, read from `Task`, so `Opportunity` and `Lead`
carry no next-step columns that could drift from the tasks.

## Product knowledge and quoting (E15)

Added in one migration by E15-01 (`20261203190500_quoting`). Every new table has
`organisationId`; row-level security comes with E12-09 for all tables at once.

| Table / change          | What it holds                                                                                                                                                                                                                                 |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Product` (new fields)  | Knowledge: `summary`, `audience`, `benefits`, `specs` (name and value rows), `sla`, `prerequisites`, `availability`, `knowledgeUpdatedAt`/`ById`; `setupFee` (ngwee)                                                                          |
| `ProductFaq`            | A product's common question and approved answer, in order                                                                                                                                                                                     |
| `Competitor`            | A named competitor and its battlecard: `strengths`, `weaknesses`, `positioning`, `questions`; name unique per organisation                                                                                                                    |
| `OpportunityCompetitor` | Which competitors are named on a deal; `Opportunity.competitorPresent` stays and is derived from it. `Opportunity.lostToCompetitorId` is new                                                                                                  |
| `Objection`             | An objection and its approved answer, optionally for a product and a sector                                                                                                                                                                   |
| `DiscoveryGuide`        | The questions to ask for a product at a stage (unique per organisation, product and stage)                                                                                                                                                    |
| `DiscoveryAnswer`       | A guide question answered on a deal                                                                                                                                                                                                           |
| `SalesAsset`            | Proof material (`CASE_STUDY DATASHEET PRESENTATION OTHER`) with sector, products, the stored file, a send count and `retiredAt`                                                                                                               |
| `Attachment`            | A file on exactly one lead, deal or account (database check), stored under the organisation's prefix                                                                                                                                          |
| `PriceRule`             | A pricing rule on a product: `kind` (`TIER TERM VOLUME BUNDLE`), `config`, `active`                                                                                                                                                           |
| `Quote`                 | A priced offer on a deal: `number` and `version` (unique per organisation), `status` (`DRAFT PENDING_APPROVAL APPROVED SENT VIEWED ACCEPTED DECLINED EXPIRED`), `validUntil`, totals in ngwee, `tokenHash` (the public token is never stored) |
| `QuoteLine`             | One product on a quote: quantity, term, unit price, rule and manual discounts, setup fee, total and the rules applied                                                                                                                         |
| `QuoteApproval`         | A request to send a quote over the sender's discount limit (`PENDING APPROVED REJECTED`), with reason and comment                                                                                                                             |
| `DiscountLimit`         | The largest discount a role may give without approval, in basis points                                                                                                                                                                        |
| `BookingPage`           | A user's public booking page: `handle` (unique), time zone                                                                                                                                                                                    |
| `MeetingType`           | A kind of meeting a user offers: name, minutes, place (`IN_PERSON CALL VIDEO`)                                                                                                                                                                |
| `Availability`          | A user's working hours per weekday, in minutes from midnight                                                                                                                                                                                  |
| `Booking`               | A booked meeting with the visitor's details, `status` (`CONFIRMED CANCELLED`) and a hashed manage token                                                                                                                                       |
| `DealRoom`              | One buyer page per deal: hashed token, welcome note, `sections`, `closedAt`                                                                                                                                                                   |
| `DealRoomStep`          | A mutual action plan step: `side` (`BUYER SELLER`), owner name, due date, done                                                                                                                                                                |
| `DealRoomView`          | Who opened a deal room, when and which section                                                                                                                                                                                                |
| `TrackedLink`           | A link sent in a message: a short `code` (unique) and the only target it redirects to                                                                                                                                                         |
| `MessageEvent`          | An `OPEN`, `CLICK` or `VIEW` of something sent                                                                                                                                                                                                |
| `LearningProgress`      | A user's progress through a product on the Learn the catalogue page                                                                                                                                                                           |
| `NotificationKind`      | gains `QUOTE_VIEWED QUOTE_ACCEPTED APPROVAL_REQUESTED MEETING_BOOKED`                                                                                                                                                                         |

## AI assistant (E16)

One migration, `20261215100000_ai_assistant`, adds everything the epic needs, so no later E16
ticket changes the schema. Every table carries `organisationId` with the tenant default.

| Model                         | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CallRecording`               | One per `EngagementEvent`: the MinIO key, type, size, duration, `consentRecorded`, who uploaded it and `expiresAt` (the organisation's retention period).                                                                                                                                                                                                                                                                                                                                                     |
| `Transcript`                  | One per event: `segments` Json (`[{ at, speaker, text }]`), `language`, `source` (`RECORDING` or `PASTED`).                                                                                                                                                                                                                                                                                                                                                                                                   |
| `ConversationSummary`         | One per event: `summary` (the paragraph shown on the timeline), and Json lists `lines`, `nextSteps`, `objections`, `peopleNamed`, `riskFlags`, each line with the index of the transcript segment it came from. `confirmedAt` is set when the rep has checked it; only confirmed summaries feed the risk rules.                                                                                                                                                                                               |
| `LeadAlert`                   | E13-48: one row per email alert owed to a lead's owner: `userId`, `leadId`, `reason` (NEW, ASSIGNED, MESSAGE), `urgent` (sent at once) and `createdAt`; `sentAt` is null while it waits for the quarter-hour's batch, and `failure` holds why an email did not go. `Membership.leadAlertEmail` and `Membership.leadDigest` are each person's own switches.                                                                                                                                                    |
| `InboxThread`                 | E14-09, E21-11: the shared inbox's state for one contact's conversation (unique per contact): `assigneeId` and `assignedAt` (null is Unassigned), `closedAt` (a later message reopens it), and `replyingById` with `replyingAt`, the polled "writing a reply" mark that lapses after 25 seconds. Status is worked out, not stored: closed, else open when the customer spoke last, else waiting. `Organisation.inboxResponseMinutes` (default 60) is when a waiting customer shows as overdue.                |
| `Connector`                   | E18-06: one outside system an organisation connected, one row per `kind` (CHAT or ACCOUNTING): `active`, the chat `channel` name and chosen `events`, the incoming webhook address or API key sealed in `secretEnc` (only `secretLast4` is shown), and `lastTestedAt` with `lastError`. The accounting push claims a record with `Contract.accountingPushedAt` or `Quote.accountingPushedAt` and stores the invoice draft's reference in `accountingRef`; `Account.accountingRef` is the customer's id there. |
| `Membership.voicemailMessage` | E14-11: the message this person leaves when a call goes to voicemail. A call itself adds no table: a contact's call is an `EngagementEvent` of type CALL and a lead's is a `LeadMessage` on the PHONE channel, each with `meta` holding `callId`, `startedAt`, `durationSeconds`, `outcome` (ANSWERED, NO_ANSWER, BUSY, VOICEMAIL), `ended` and `voicemailLeft`.                                                                                                                                              |
| `Membership.language`         | E21-20: the language this person reads the interface in, in this organisation: `en` (default), `bem`, `nya` or `toi`. The translations are code (`src/modules/language/catalogues/`), not data; an unknown value, or a draft translation in production, shows English.                                                                                                                                                                                                                                        |
| `OfflineSync`                 | E21-19: one thing a person did offline as the server answered it: `userId`, `clientId` (made on the device, unique per user and organisation, so a repeat writes nothing), `kind` (ENGAGEMENT, NOTE, CHECK_IN), `status` (PENDING while being written, then SYNCED or REJECTED; a conflict leaves no row so it can be sent again), `message`, `queuedAt`. The offline copy itself is on the device (IndexedDB), not in the database.                                                                          |
| Journeys (E21-14)             | Follow-up sequences extended in place. `Sequence.trigger` (MANUAL, LEAD_CREATED, LEAD_STATUS, DEAL_STAGE) with `triggerValue`, and the exits `stopOnReply` and `stopOnStage`. `SequenceStep` gains the BRANCH action with `branchOn` (REPLIED, LEAD_STATUS, DEAL_STAGE), `branchValue` and `branchToOrder` (a later step, or null to end). `SequenceEnrolment` keeps `repliedAt`, `stageAtEntry` and, for a deal trigger, `opportunityId`. A BRANCHED `SequenceEvent` records which way each person went.     |
| `KnowledgeGap`                | A question the knowledge base could not answer: `question`, `normalised` (unique per organisation, so a repeat raises `timesAsked`), `askedById`, `channel`, `resolvedAt`.                                                                                                                                                                                                                                                                                                                                    |
| `AgentHandover`               | The agent passing a lead to a person: `leadId`, `summary`, `reason`, `sourceKey`, `bookingId`, `at`.                                                                                                                                                                                                                                                                                                                                                                                                          |

Fields added to existing models, all with defaults so existing rows keep working:

- `Organisation.aiAgentOff` (the kill switch), `callRecording`, `recordingRetentionDays` (365).
- `LeadMessage.automated` and `meta` (`{ sources, draftedWithBrutus }`).
- `Insight.opportunityId`, `sourceQuote`, `dedupeKey` (unique per organisation), `dismissedReason`,
  `dismissedById`, `dismissedAt`: deal risk flags (E16-06).

Row-level security is not in the database yet (E21-18 adds it for every table at once).

## Capture and visibility (E17)

Added in one migration by E17-01 (`20261203205000_capture`). Every new table has
`organisationId`; row-level security comes with E12-09 for all tables at once. Amounts are
ngwee; `Target.amount` and the snapshot totals are `BIGINT` because a team's quarter can pass
2^31 ngwee.

| Table                    | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `StageChange`            | Each move of a deal: `fromStage` (null when created), `toStage`, `at`, `byId`. Written with the move; earlier moves are backfilled from `AuditLog`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `Target`                 | A sales target for a period, for one user or one team, in ngwee                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `ForecastSnapshot`       | The forecast as it stood when taken: period, owner (null for everyone), commit, best case, closed and weighted totals                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `ForecastSnapshotDeal`   | One deal in a snapshot as it was then: stage, amount, close date, grade                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `MailboxConnection`      | A user's own connected mailbox and calendar (`GOOGLE MICROSOFT`), one per provider: address, tokens sealed with `LEADGEN_ENCRYPTION_KEY` for the row (blank once disconnected), `tokenExpiresAt`, scopes, `status` (`ACTIVE ERROR REVOKED`), what the user syncs (`syncMail`, `syncCalendar`), `syncedTo` (read up to here), `lastSyncAt` and `lastError` in words (E17-05). A disconnected row stays as `REVOKED` so its items are still known. `Organisation.syncFullBody` (default false) keeps the whole text of synced mail.                                                                                                                                                                                                                                                                                                    |
| `SyncedItem`             | An email or meeting (`EMAIL MEETING`) the sync brought in. `externalId` is the id every copy shares (Message-ID, iCalendar UID), looked up across the organisation so a colleague's mailbox never adds it twice. `eventId` (an engagement event on an account) or `leadMessageId` (a message on a lead) is what it became; `private` means the user took it out and it must not return (E17-05). E14-10: `MailboxConnection.sendAs` sends the user's email from the mailbox; a mail sent that way is a `SyncedItem` with `sentAt` (counted for the hourly and daily limits in `mailsync/sending.ts`, and known so the sync does not add the sent copy). `Contact.emailInvalid` and `Lead.emailInvalid` (with `emailInvalidAt`) hold the address a hard bounce came back for; it blocks sending while it is still the record's email. |
| `WebVisitor`, `WebVisit` | E17-06: website visitor tracking, on the tables E17-01 prepared. `WebVisitor` is one browser on the organisation's website (`cookieId`, the script's first-party id, unique per organisation), tied to a `leadId` or `contactId` once known (a tracked link or a form; both cascade), with `firstSeenAt`, `lastSeenAt` and `lastAlertAt` (the owner is told at most once a day). `WebVisit` is one page opened: `page` (the path, never the query string), `title`, `referrer` (the host only), `highIntent`, `at`. No IP address is stored. Visits are deleted after 180 days by the nightly job. `Organisation.siteKey` (unique, public) names the organisation to the script; `siteTracking`, `siteConsentBanner` and `siteHighIntent` are its settings.                                                                          |
| `SavedReport`            | A user's saved report: name, `definition` (JSON: source, columns, filters, groupBy, measure, view, pinned; checked against `SOURCE_FIELDS` in `modules/reports`), `shared` with colleagues                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

## Marketing and customer success (E19)

Added in one migration by E19-01 (`20261203300000_marketing_cs`). Every new table has
`organisationId`; row-level security comes with E12-09 for all tables at once.

| Table / change              | What it holds                                                                                                                                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Contact` (new fields)      | `consentMarketing`, `consentAt`, `consentSource`. The migration copies `Account.consentMarketing` to the account's contacts once (`account`)                                                                       |
| `Organisation` (new field)  | `campaignApprovalOver`: a campaign to more people than this needs a second person to approve it (default 500)                                                                                                      |
| `SequenceStep` (new fields) | `variants` (two or three templates) and `splitSeed`; `SequenceEvent.variant` records which one a person got                                                                                                        |
| `Segment`                   | A named group of people: `kind` (`STATIC DYNAMIC`) and its `filter`                                                                                                                                                |
| `SegmentMember`             | A contact or lead in a static segment, once each                                                                                                                                                                   |
| `Campaign`                  | One template on one channel to a segment: `status` (`DRAFT PENDING_APPROVAL SCHEDULED SENDING SENT CANCELLED`), `sendTime` (`NOW SCHEDULED BEST_TIME`), variants, split seed, winner, approval and test-send times |
| `CampaignSend`              | One person sent a campaign: address, variant, `status` (`QUEUED SENT DELIVERED FAILED SKIPPED`) with reason, sent, delivered, replied and opted-out times, and the lead it produced                                |
| `SendTimeStat`              | Messages sent and answered per channel, weekday and hour (Africa/Lusaka), computed nightly                                                                                                                         |
| `HandoverTemplate`          | The checklist a won deal's handover starts from, for one product or any (`steps` JSON)                                                                                                                             |
| `Handover`                  | One per won deal: delivery owner, `status` (`OPEN IN_PROGRESS DONE`), won and live times, welcome sent                                                                                                             |
| `HandoverItem`              | A step of a handover: label, owner, due date, done                                                                                                                                                                 |
| `SupportCase`               | A case on an account: subject, `severity` (`LOW MEDIUM HIGH CRITICAL`), `status` (`OPEN PENDING RESOLVED`), opened and resolved times, owner, `source` and the help desk's `externalRef` (unique per source)       |

## Platform scale (E18)

Added in one migration by E18-01 (`20261203400000_platform_scale`). Every new table has
`organisationId`; row-level security comes with E12-09 for all tables at once.

| Table / change                                    | What it holds                                                                                                                                                                  |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Lead`, `Account`, `Contact`, `Opportunity` (new) | `customFields`: the record's values for the organisation's custom fields, keyed by field key (`{}` by default)                                                                 |
| `Team`                                            | A sales team: name (unique per organisation), manager, optional parent team                                                                                                    |
| `TeamMember`                                      | A person in a team, once each. Moving someone does not change who owns their records                                                                                           |
| `Territory`                                       | A territory by `regions` and `sectors`, worked by one team                                                                                                                     |
| `CustomFieldDef`                                  | A custom field: record type (`LEAD ACCOUNT CONTACT OPPORTUNITY`), `key` (unique per type), label, `type` (`TEXT NUMBER DATE SELECT BOOLEAN`), choices, required, order, active |
| `MergeLog`                                        | A merge of duplicates: the kept and merged ids, a snapshot of what was merged, who and when                                                                                    |
| `WebhookEndpoint`                                 | Where record events go: HTTPS URL, the events, the signing secret stored encrypted (it is needed to sign) with its last four characters, active, failing since                 |
| `WebhookDelivery`                                 | One event to one endpoint: event id, payload, `status` (`PENDING SUCCEEDED FAILED`), attempts, response code, next attempt                                                     |
| `PushSubscription`                                | A device a user turned push alerts on for: endpoint (unique), keys, label                                                                                                      |

## Key design decisions

- **One database, an `organisationId` on every business table** (ADR-005), read and written only through the tenant client. No schema or database per tenant, no row-level security yet (E12-09).
- **Stages are each organisation's own list** (E12-17). `Opportunity.stage` is the key of one of its organisation's `PipelineStage` rows; the scoring rules and dashboards are written against stage position and probability, never stage names.

- **Lead is separate from Opportunity** (challenge: "lead vs pipeline separation"). Conversion creates Account (or links existing) + Opportunity and marks Lead CONVERTED.
- **Buying committee is per-opportunity**, not per-account - the same contact can be Champion on one deal and Blocker on another.
- **Subscriptions = "service usage"**: what the account already buys. Drives whitespace and recommender.
- **EngagementEvent is the single timeline**: emails, calls, tours, demos, notes all land here. Integrations write here too.
- **Score fields are denormalised on Opportunity** for fast Kanban; `ScoreHistory` gives trend.
- **Recommendation and Insight are materialised**, regenerated by jobs - the UI never computes them on request.
- **AiArtifact caches every LLM call** so demo works offline. The cache is per organisation: words cached for one are never served to another.
- **Money as integers**: minor units of the organisation's currency (ngwee for the default kwacha), never converted. Format with `formatFor(locale)` (`src/lib/format.ts`); BalloCRM's own prices and `Payment` amounts stay in kwacha (`formatZMW`).
- **Custom field values live on the record** (E18-03): `customFields` JSON keyed by the field's `key`, which never changes once made (a rename changes only the label). Values are checked against `CustomFieldDef` on save; switching a field off keeps them, deleting it removes them from every record. Filters and text search read the JSON with SQL that names the organisation itself, since the tenant client cannot scope raw SQL.
- **Merging duplicates moves every relation found in the schema** (E18-04): `Prisma.dmmf` lists each foreign key to the record type, so a table added later is moved too. Where the kept record already holds the same compound key (a segment, a campaign send, a committee seat) the merged record's row is dropped; a one-to-one row (`AccountPlan`) is kept from the kept record when it has one. The match rules (same email 70, phone 50, company name 60, website domain 40, capped at 100) are a table in `src/modules/duplicates/service.ts`.

## Seed sizes

2 organisations (the demo organisation "Luangwa Networks" holds all the data below; "Ballo" is the platform's own and holds only the admin's second membership) · 8 users · 60 accounts · 180 contacts · 40 leads · 150 opportunities · 8 products · 110 subscriptions · 600 engagement events · 25 contracts · 3 templates · ~40 insights · ~120 recommendations.
