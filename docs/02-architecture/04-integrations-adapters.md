# Integration Adapters

## Pattern

```ts
export interface SmsAdapter {
  send(to: string, body: string): Promise<{ id: string; status: "QUEUED" | "SENT" | "FAILED" }>;
}
export interface TelephonyAdapter {
  call(to: string, from: string): Promise<{ callId: string }>;
}
export interface ErpAdapter {
  pushOrder(order: ErpOrder): Promise<{ erpOrderId: string }>;
}
export interface EspfAdapter {
  syncAccount(acc: EspfAccountPayload): Promise<{ espfId: string }>;
  pullStatus(espfId: string): Promise<EspfStatus>;
}
export interface EmailAdapter {
  send(msg: OutboundEmail): Promise<{ messageId: string }>;
}
```

Resolved by `getAdapter('sms')` reading `INTEGRATION_MODE=mock|live`. Every call logged to `IntegrationLog`. Every inbound creates an `EngagementEvent`.

## Organisations (ADR-005)

BalloCRM is multi-tenant, so every adapter call and every inbound item belongs to one
organisation:

- **Outbound** calls are made for the signed-in user's organisation; the `IntegrationLog` row is
  written there. A call that names no organisation is refused, not logged somewhere else.
- **Inbound webhooks name the organisation in the URL:** `?org=<slug>` on
  `POST /api/v1/webhooks/balloads` and `POST /api/v1/webhooks/email/inbound`. A missing, unknown
  or suspended slug is answered 401, exactly like a bad signature, and writes nothing.
  Contacts, open leads and message ids are matched inside that organisation only: the same
  phone, email or message id in another organisation is not a match and not a duplicate.
- **The public form** is `/enquiry?org=<slug>` for a customer's own website. Without `org` it is
  BalloCRM's own "talk to sales" form and writes to the organisation named by
  `PLATFORM_ORG_SLUG`.
- **API keys** belong to an organisation; `POST /api/v1/leads/intake` creates the lead in the
  key's organisation.
- **Webhook secrets are per organisation (E12-19).** Each organisation makes its own secret
  for each inbound webhook in Settings > Integrations (shown once, stored encrypted with
  `WEBHOOK_ENCRYPTION_KEY`). A call is verified only with the secrets of the organisation it is
  for: its own, plus the one it replaced for 24 hours after a rotation. An organisation that has
  not made one is still verified with the environment-wide `EMAIL_WEBHOOK_SECRET` or
  `BALLOADS_WEBHOOK_SECRET` (the migration path; security doc and runbook). Code:
  `src/modules/integrations/webhook-secrets/`. There is still no BalloAds API key per
  organisation: every organisation sends through the environment's one key.

## Mock integrations service (`mock-integrations/`, Express, port 4100)

| Endpoint                                                                                                              | Behaviour                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| POST /sms                                                                                                             | returns QUEUED, 2s later POSTs delivery receipt to app webhook                                                                                                                                                                                                                                                                                               |
| POST /telephony/call                                                                                                  | returns callId; emits CALL event with random 1–6 min duration                                                                                                                                                                                                                                                                                                |
| GET /telephony/calls/:callId                                                                                          | E14-11: the call again, by its id. `POST /telephony/call` also answers with `outcome` (a number ending 01 is NO_ANSWER, 02 BUSY, 03 VOICEMAIL, else ANSWERED) and `voicemailLeft` when a `voicemail` message was sent. Live (`TELEPHONY_API_URL`, `TELEPHONY_API_KEY`), the provider serves `POST {url}/calls` and `GET {url}/calls/{id}` with the same body |
| POST /chat/messages                                                                                                   | E18-06: `{ channel, text, url }` returns `messageId`. Live, team chat is the organisation's own incoming webhook (`{ text }`), not this service                                                                                                                                                                                                              |
| POST /accounting/customers                                                                                            | E18-06 (assumed contract): `{ externalRef, name }` returns `customerRef`; the same `externalRef` is the same customer                                                                                                                                                                                                                                        |
| POST /accounting/invoices                                                                                             | E18-06 (assumed contract): `{ externalRef, customerRef, title, currency, lines[], total }` returns `invoiceRef`, status DRAFT; once per `externalRef`                                                                                                                                                                                                        |
| POST /erp/orders                                                                                                      | returns `ERP-xxxx`; echoes line items                                                                                                                                                                                                                                                                                                                        |
| POST /espf/accounts                                                                                                   | returns `ESPF-xxxx`; GET /espf/accounts/:id returns status cycling ACTIVE/SUSPENDED                                                                                                                                                                                                                                                                          |
| POST /email/send                                                                                                      | logs; returns messageId                                                                                                                                                                                                                                                                                                                                      |
| POST /api/v1/collections/mobile-money, GET /api/v1/collections/check-status                                           | Lipila payments (E12-10): `Pending`, settled after `PAYMENT_DELAY_MS`; callback posted                                                                                                                                                                                                                                                                       |
| Mock UI page `/settings/integrations` shows last 20 IntegrationLog rows live (polling) - this is what we show judges. |

## eSPF (internal, unknown)

We don't know its API. Document an _assumed_ contract (`EspfAccountPayload: {externalRef, name, sector, services[]}`) and state explicitly on stage: "adapter boundary is defined; the mapping is a 1-day task once Infratel shares the spec." (eSPF is an internal system of Infratel, the first customer; for any other organisation it is an example of a customer-specific adapter.)

### Assumed eSPF contract (E9-07)

**Everything in this section is assumed.** Infratel has not shared the eSPF API. The adapter
boundary (`EspfAdapter` in `src/modules/integrations/types.ts`) is fixed; only the mock
(`MockEspfAdapter`) and the mock-integrations service implement it today. When the real spec
arrives, the change is one live adapter class plus the mapping in `buildEspfPayload`.

| Item          | Assumed value                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------- |
| Sync          | `POST /espf/accounts` with `EspfAccountPayload` (below); the same `externalRef` again updates it  |
| Response      | `200/201 { espfId: "ESPF-xxxx", status: "ACTIVE" or "SUSPENDED" }` (`id` accepted for `espfId`)   |
| Status        | `GET /espf/accounts/:espfId` returns `{ espfId, status }`                                         |
| Errors        | non-2xx with problem JSON `{ detail }`; the call is logged as FAILED and the user sees the detail |
| Auth, retries | unknown; nothing is sent today. Retry is manual (press the button again)                          |

```text
EspfAccountPayload (assumed) {
  externalRef: string   // our Account.id, the key eSPF stores us under
  name:        string   // Account.name
  sector:      Sector   // our enum: BANKING MINING TELECOMS GOVERNMENT NGO RETAIL ENERGY EDUCATION_HEALTH
  services:    string[] // product codes of the account's active subscriptions, unique, sorted
}
```

In the app: **[Sync to eSPF]** on the Account 360 Overview tab, for MANAGER and ADMIN only
(`syncAccountToEspf` in `src/modules/integrations/mutations.ts`). Each sync writes one `ESPF`
row in `IntegrationLog` with the returned id and status (shown in Settings, Integrations) and an
`EXPORT` audit row on the account.

## Built on the adapters (E9-04 to E9-07)

- **Settings, Integrations (E9-04, ADMIN):** the last 20 `IntegrationLog` rows, newest first,
  polled every 3 seconds without a reload; failed rows carry a red "Failed" badge and icon. One
  test button per adapter sends a harmless sample call (fictional number and address).
- **ERP push on won (E9-05):** `changeOpportunityStage` calls `pushWonOrder` after a move to
  `CLOSED_WON` is saved. The order is `{ externalRef: opportunity id, accountRef, accountName,
lineItems[], total }`: one line per product code, quantity 1, the deal amount split by list
  price (assumed: deals carry no quantities). Idempotency: `Opportunity.erpPushedAt` is claimed
  with a conditional update, so a deal is pushed once; `erpOrderId` keeps the ERP id. A failed
  push is logged as FAILED, releases the claim and never blocks or undoes the move.
- **Call and SMS from a contact (E9-06):** on the Account 360 Contacts tab, for roles with
  `engagement.log`; disabled without a phone. A call (mock telephony) writes a `CALL` event with
  `meta.durationSeconds`; an SMS writes an `SMS` event with `meta.messageId` and
  `meta.status: QUEUED`, which the delivery receipt webhook moves to `SENT`. The timeline shows
  the status. Both calls write `IntegrationLog` rows.

## Live provider: BalloAds (SMS, email and WhatsApp)

Outbound and inbound comms go through the **BalloAds API**. It replaces the earlier
Africa's Talking and Resend options. Owner: Dev C (Chisowa).

- **Modes:** `INTEGRATION_MODE=mock` (local, CI, demo fallback) uses `mock-integrations`;
  `INTEGRATION_MODE=live` uses the BalloAds adapters. Telephony, ERP and eSPF stay on the mock.
- **Adapters:** `BalloAdsSmsAdapter` implements `SmsAdapter`, `BalloAdsEmailAdapter` implements
  `EmailAdapter` and `BalloAdsWhatsAppAdapter` (E9-10) implements `WhatsAppAdapter`, in
  `src/modules/integrations/adapters/balloads/`. Callers never import them directly; they use
  `getAdapter('sms' | 'email' | 'whatsapp')`. The Messages page (`src/modules/messages/`) is the
  main caller.
- **Inbound:** BalloAds delivery receipts and replies arrive at
  `POST /api/v1/webhooks/balloads?org=<slug>`, verified with the organisation's own secret, or
  `BALLOADS_WEBHOOK_SECRET` while it has none. A bad or
  missing signature, or an unknown `org`, returns 401 and writes nothing. Each verified event writes an `IntegrationLog` row and,
  for replies, an `EngagementEvent` on the matching contact's account.
- **Failures:** a BalloAds error or timeout is logged as a failed `IntegrationLog` row and never
  crashes the calling action. Retry is manual from the Integrations tab.
- **Mock parity:** `mock-integrations` mirrors the BalloAds request and response shapes, so
  switching modes changes no calling code.

| Variable                  | Purpose                                                                            |
| ------------------------- | ---------------------------------------------------------------------------------- |
| `BALLOADS_API_URL`        | Base URL of the BalloAds API                                                       |
| `BALLOADS_API_KEY`        | API key, sent on every request                                                     |
| `BALLOADS_WEBHOOK_SECRET` | Verifies inbound webhooks from BalloAds for organisations without their own secret |
| `WEBHOOK_ENCRYPTION_KEY`  | Encrypts the per-organisation webhook secrets at rest                              |

**Where the key lives:** local, in your own `.env` (copied from the team's private access doc);
deployed, in `/var/apps/ballocrm-<env>/deploy/.env` on the host and in the Vercel project's
environment variables. Never in the repo, chat, tickets or PR descriptions.

**What we know** (from the BalloAds backend README, checked Nov 2026):

| Item     | Value                                                                                                                                                                                               |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Base URL | prod `https://app-api.balloads.com`, staging `https://app-api-staging.balloads.com`, dev `https://app-api-dev.balloads.com`. Keys are per environment: a key only works on the host that issued it. |
| Auth     | header `x-api-key: <key>`                                                                                                                                                                           |
| Keys     | `ba_live_...` sends for real; `ba_test_...` sends with a ` [TRIAL]` suffix. Use a test key for dev and stage.                                                                                       |
| SMS      | `POST /v1/messaging/sms/send` with `{ "message": "...", "recipients": ["097..."] }`. Sender ID is the company's own; it cannot be set per message.                                                  |
| Email    | `POST /v1/messaging/email/send` with one of `templateId`, `htmlBody` or `message`, plus optional `variables`.                                                                                       |
| WhatsApp | `POST /v1/messaging/whatsapp/send` with `{ "message": "...", "subject": "<header>", "recipients": ["+260..."] }`. BalloAds fits the text to an approved template (E9-10).                           |
| Credits  | Charged only for successful dispatches; failures are logged and free. Optional per-key rate limit.                                                                                                  |
| Errors   | `401 {"error":"Invalid API key."}`; `400` problem JSON with `detail` (for example "At least one recipient is required.")                                                                            |

**Open questions and what E9-08 implemented.** BalloAds has not confirmed any of these yet.
Everything marked **assumed** is our guess, built so that changing it touches one function in
`src/modules/integrations/service.ts`. The mock-integrations service (E9-02) uses the same
assumed shapes, so mock and live mode behave alike.

1. **Success response shape for SMS and email.** _Assumed:_ SMS returns
   `{ id, status, ... }` and email `{ messageId, status, ... }`. The parsers
   (`parseSmsResponse`, `parseEmailResponse`, `parseWhatsAppResponse`) are tolerant: the id may be
   `id`, `messageId`, `requestId` or `batchId`, at the top level or under `data`. The BalloAds
   backend answers with `requestId` and a `results[]` array; a result with `success: false` makes
   an SMS or WhatsApp `FAILED` and an email an `INVALID_REQUEST` failure (E9-10). Status words map to ours (`mapSmsStatus`):
   QUEUED/ACCEPTED/PENDING/SCHEDULED to `QUEUED`, SENT/DELIVERED/SUCCESS to `SENT`,
   FAILED/REJECTED/UNDELIVERED/ERROR to `FAILED`, anything else to `QUEUED`. A 2xx reply without
   an id is logged as a failed call (`INVALID_RESPONSE`). _Assumed:_ the email recipient field is
   `recipients[]`, the same as SMS (the README does not name it).
2. **Delivery receipts and replies.** _Assumed:_ BalloAds pushes them to
   `POST /api/v1/webhooks/balloads`; no polling is built. Signature (_assumed_): header
   `x-balloads-signature: sha256=<hex>`, the HMAC-SHA256 of the raw body keyed with the
   organisation's own secret, or `BALLOADS_WEBHOOK_SECRET` while it has none (the `sha256=`
   prefix is optional). No secret for the organisation means every request is rejected. There is no timestamp, so replay protection is a follow-up once BalloAds
   says what it sends. Payloads (_assumed_, `?` marks optional fields):

   ```text
   delivery receipt: { event: "sms.status" | "email.status" | "whatsapp.status",
                       id: <message id from the send call>,
                       status: "SENT", recipients?: [...], error?: string, occurredAt?: ISO 8601 }
   reply:            { event: "sms.reply" | "email.reply" | "whatsapp.reply", id?: <inbound message id>,
                       from: <phone or email>, message: string, subject?: string,
                       inReplyTo?: <our message id>, occurredAt?: ISO 8601 }
   ```

   What the app does: a bad or missing signature returns 401 and writes nothing. A signed body we
   do not recognise returns 400 and writes a FAILED `IntegrationLog` row. A receipt stores the
   status in `EngagementEvent.meta.status` (plus `providerStatus`, `statusAt`, `statusError`) on
   every event whose `meta.messageId` is that message id, and in `payload.deliveryStatus` of the
   outbound `IntegrationLog` row; there is no status column (callers that log an SMS or email
   event, such as E9-06, must put the returned id in `meta.messageId`). A failed delivery writes a
   FAILED `IntegrationLog` row. A reply becomes an `EngagementEvent` (`SMS`, `EMAIL_IN` or `WHATSAPP`, with `meta.unread: true`
   for the Messages page) on the
   account of the first contact whose phone (E.164, local forms normalised) or email
   (case-insensitive) matches; an unknown sender is logged with `matched: false` and creates no
   event. A reply with an `id` already recorded (`meta.providerEventId`) is logged but not
   duplicated. Every verified request writes one `IntegrationLog` row with direction `IN`.

3. **A `ba_test_` key for dev and stage.** Still needed from BalloAds. Enforced in code
   (`checkBalloAdsSettings`): unless `APP_ENV=prod`, only a key starting `ba_test_` is used; a
   live or unrecognised key fails the call as a logged `CONFIG` error before any request is
   sent. A missing URL or key fails the same way. Callers never see an exception: every call
   resolves to an `AdapterResult` (`ok: false` with `CONFIG`, `HTTP`, `TIMEOUT`, `NETWORK`,
   `INVALID_REQUEST` or `INVALID_RESPONSE`). Calls time out after 10 seconds.

## Payments: Lipila (E12-10)

```ts
export interface PaymentsAdapter {
  collectMobileMoney(req: MobileMoneyCollection): Promise<PaymentProviderState>;
  checkStatus(reference: string): Promise<PaymentProviderState>;
}
```

`getAdapter('payments', { organisationId })` returns `LipilaPaymentsAdapter`
(`src/modules/integrations/adapters/lipila/`) pointed at Lipila when `INTEGRATION_MODE=live`
and at mock-integrations otherwise; the mock speaks the same wire format. Every call is logged
to `IntegrationLog` as `PAYMENT` with the payer's number masked; callbacks are logged as `IN`.
The adapter never throws: no URL or key gives a `CONFIG` failure ("not configured"), and outside
`APP_ENV=prod` only a sandbox key (`lsk_...`) is accepted. Variables: `LIPILA_API_URL`,
`LIPILA_API_KEY`, `LIPILA_WEBHOOK_SECRET` (all blank by default).

**The contract is unverified.** Lipila's own documentation (docs.lipila.dev) could not be read
when this was built. What we send comes from three third-party clients, and must be checked
against Lipila, with a sandbox key, before the first live payment:

- payrail 0.1.3 (Rust), `src/providers/lipila/{client,config,collection,mapper,webhook}.rs`
  (docs.rs/crate/payrail/0.1.3): base URLs `https://api.lipila.dev` (sandbox) and
  `https://blz.lipila.io` (production); `POST /api/v1/collections/mobile-money` and
  `GET /api/v1/collections/check-status?referenceId=...`; the key in `x-api-key`; `callbackUrl`
  as a header; whole-kwacha amounts; status words `Pending`, `Successful`/`Success`, `Failed`,
  anything else in progress; provider id in `externalId`, then `identifier`; callbacks signed
  Standard Webhooks style (below).
- lipila_flutter 1.0.3 (Dart, pub.dev): `callbackUrl` in the body; request fields `referenceId`,
  `amount`, `accountNumber`, `currency`, `narration`; sandbox keys `lsk_`, production `lpk_`;
  sandbox numbers 0977000001 (success), 0977000002 (failure), 0977000003 (pending); callback
  fields `referenceId`, `status`, `amount`, `currency`, `accountNumber`, `message`. It says to
  "validate webhook signatures (if provided by Lipila)", so signing may not exist at all.
- lipila-mcp (glama.ai/mcp/servers/g8phvw4k77): the same request fields with `narration`
  required, and a callback example with `paymentType`, `type`, `identifier`, `externalId`.

| Call               | Request                                                                                                                                                                                              | Answer we read                                                                         |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Collect            | `POST {LIPILA_API_URL}/api/v1/collections/mobile-money`, `x-api-key`, `callbackUrl` header, body `{ referenceId, amount (kwacha), narration, accountNumber (260...), currency: "ZMW", callbackUrl }` | `status`, `referenceId`, `externalId` or `identifier`, `amount`, `currency`, `message` |
| Status             | `GET {LIPILA_API_URL}/api/v1/collections/check-status?referenceId=...`, `x-api-key`                                                                                                                  | the same                                                                               |
| Callback (inbound) | `POST /api/v1/webhooks/lipila?org=<slug>`; we set this as `callbackUrl`                                                                                                                              | only `referenceId`                                                                     |

**Asynchronous, and the callback is a hint.** A mobile money payment is approved on the payer's
phone, so it stays `PENDING` until a status check says otherwise. The Billing tab checks every
3 seconds while one waits; the callback triggers the same check. When `LIPILA_WEBHOOK_SECRET` is
set the callback must carry a valid Standard Webhooks signature (headers `webhook-id`,
`webhook-timestamp`, `webhook-signature`; `v1,<base64 HMAC-SHA256 of "id.timestamp.body">`
keyed with the base64-decoded secret, a `whsec_` prefix dropped; 5 minutes tolerance), or it is
answered 401. Whether or not it is signed, its body is never taken as the outcome: we ask
Lipila for the status of the `referenceId` it names in the organisation its `org` names, and
confirm only on `Successful` with our amount and currency. So a forged callback can at most
make us ask about one of our own payments. An unknown or suspended `org` gets 401 like a bad
signature; a read-only organisation is served, since paying is how it gets out.

Card collections (`/api/v1/collections/card`, with a hosted page to redirect to) exist in
Lipila but are not built: mobile money covers MTN, Airtel and Zamtel, and nothing about a card
passes through or is stored by us either way.

## Lead intake (E9-09)

Leads come in on their own through four channels. Each hands its item to one function,
`ingestLead` in `src/modules/pipeline/intake/handler.ts`, so the rules are the same everywhere.

| Channel                        | Entry point                                              | `Lead.channel`        | Dedupe reference        |
| ------------------------------ | -------------------------------------------------------- | --------------------- | ----------------------- |
| Website form                   | `/enquiry?org=<slug>` (public page, server action)       | `WEB_FORM`            | none (matched by email) |
| Inbound email, unknown sender  | `POST /api/v1/webhooks/email/inbound?org=<slug>` (E9-03) | `EMAIL`               | `messageId`             |
| BalloAds reply, unknown sender | `POST /api/v1/webhooks/balloads?org=<slug>` (E9-08)      | `SMS` or `EMAIL`      | provider event `id`     |
| Another system                 | `POST /api/v1/leads/intake` with an API key              | `API` (or `WEB_FORM`) | `externalId`            |

Each channel names its organisation (the slug, or the API key); every rule below is applied
inside that organisation only.

Rules, in order:

1. Build the lead fields. What the person typed wins; gaps are filled from the email address
   (company from a business domain, never from free mail such as Gmail; name from the display
   name or the address), the first valid phone number in the message, and a sector guessed from
   keywords. An item with no email and no phone is refused.
2. The same channel reference seen before is a duplicate: no new lead (webhook retries).
3. A sender who is already a contact gets a `NOTE` engagement event on their account, not a lead.
4. A sender with an open lead (New, Contacted, Qualified) gets the message added to its notes.
5. Otherwise a new lead: owned by the API key's rep, else by the owner of the account whose
   website matches the email domain, else unassigned (the pool reps pick up from).

Every write is audited (actor null for public and webhook channels, with the organisation passed
to `withAudit`). The raw item is kept on
`Lead.intake` (capped at 10 KB). A failed intake never fails a webhook: the webhook still logs
the item, with the intake error.

Not built yet, and why: Gmail mailbox sync (OAuth and Google's restricted-scope review; forward a
shared inbox to the email webhook instead), social platform DMs and lead forms (Meta and LinkedIn
app review), and likes, follows or mentions (an engagement signal for known accounts, not a lead).
Field extraction is rule-based today; once Brutus narration lands (E5-02) it can add a structured
extraction step behind the same `buildLeadDraft` contract.

## Web search and page fetch for the lead engine (E13-07)

Code: `src/modules/integrations/web/`. The lead engine's sources and enrichers read the public web
only through these two functions; neither ever throws.

**`webSearch()(query, options, { scope, dailyLimit })`** (`search.ts`) returns
`{ results, provider, cached, capped }`.

- Providers, in order: **Brave Search API** (`BRAVE_SEARCH_API_KEY`), then **Google Programmable
  Search** (`GOOGLE_SEARCH_API_KEY` and `GOOGLE_SEARCH_ENGINE_ID`) when Brave fails or is not set
  up. With `INTEGRATION_MODE=mock`, or no key at all, the mock answers from recorded fixtures
  (`web/fixtures/search-results.ts`, fictional organisations), so the engine runs offline.
- Options: `region` (country code), `since` (days), `limit` (at most 20; Google returns 10).
- Results are cached per scope (the organisation) per query per UTC day, so a repeat makes no
  call. Each scope has a daily allowance (`dailyLimit`, from its plan); once used, `capped` is
  true and no provider is called. Cache and allowance live in the server process; the lead
  engine's run log records use per organisation (E13-04).
- Every provider call writes an `IntegrationLog` row with adapter `SEARCH` (query, provider,
  result count or error, duration). Results with the same URL are kept once.

**`fetchPage(url)`** (`fetch-page.ts`) returns `{ ok: true, page }` with `title`, readable `text`,
`contentHash` (sha256, to tell when a watched page changed), `kind` (html, text or pdf) and
`finalUrl`, or `{ ok: false, reason }`.

- **Refused before any request:** anything but http and https, URLs with credentials, and the
  networks whose terms forbid automated access (LinkedIn, Facebook, Instagram, X, TikTok, with
  their subdomains), whatever robots.txt says.
- **Private addresses:** the host is resolved first and refused when any address is loopback,
  private, link-local, carrier-grade NAT, multicast or reserved (IPv4, IPv6 and IPv4-mapped).
  The connection then uses exactly those checked addresses, so DNS cannot be switched between
  the check and the request. Every redirect hop is checked again.
- **robots.txt** is read once per site per day and obeyed for `BalloCRMBot` (the group naming us
  wins over `*`; the longest matching rule wins). A missing file allows everything; a file that
  cannot be read, or answers 5xx, means stay out (RFC 9309).
- **Limits:** one request per host every 2 seconds, 4 requests at once across all hosts, 15 s per
  request, 10 MB per response, 5 redirects. Sent as `BalloCRMBot/1.0`, with nothing about the user.
- **Content:** HTML is cleaned to text (scripts, styles and navigation markup dropped, one line per
  block); plain text as it is; PDF text through `pdfjs-dist` (a scanned PDF has no text, and a
  broken one answers `UNREADABLE`). Other types answer `UNSUPPORTED_TYPE`.
- Every call writes one `IntegrationLog` row with adapter `WEB`: URL, final URL, status, size,
  kind and duration, or the reason it was refused. The page text is never copied into the log.

## Lead engine channels (E13)

The lead engine's sources live in `src/modules/leadgen/` (E13-04), not in the adapter registry;
they reach providers through these pieces in `src/modules/integrations/`:

- **Lead webhook receiver** (E13-05): `/api/v1/webhooks/leads/{source}`, one verifier per source
  (HMAC-SHA256 headers including Meta's `X-Hub-Signature-256`, and the GET verify-token
  challenge). One Meta callback is routed by object and field to `whatsapp`,
  `facebook-messenger`, `instagram-dm`, `meta-comments` or `meta-lead-ads`.
- **ConversationAdapter** (E13-05): `sendReply(person, channel, text)` for WhatsApp, Messenger,
  Instagram, SMS and email, with a mock for each; SMS and email map to the BalloAds adapters.
  Writes outbound `LeadMessage` rows.
- **Web search and page fetch** (E13-07, above).
- **Brutus extraction and classification** (E13-06): `extractStructured` and `classifyText` in
  `src/lib/llm.ts`, every value checked against its source text.
- **Mock feeds:** mock-integrations serves each source's recorded fixtures, so the engine runs
  with the network off.
