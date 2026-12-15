# mock-integrations

A small Express service on port 4100 that stands in for SMS, telephony, ERP, eSPF and outbound
email when `INTEGRATION_MODE=mock` (local, CI and the demo fallback). Ticket **E9-02** (Dev C).
Spec: `docs/02-architecture/04-integrations-adapters.md`.

It is a self-contained package (its own `package.json`, `pnpm-lock.yaml` and `Dockerfile`, plain
ES modules, Express as the only dependency). The root `pnpm lint` covers it; its tests run here.

## Run it

```bash
cd mock-integrations
pnpm install
pnpm start          # http://localhost:4100
pnpm test           # node:test, no extra dependencies
```

Or in a container from the repo root: `docker compose up mock-integrations` (alone) or
`docker compose up` (the whole stack). Compose runs its healthcheck against `GET /health`.

| Variable                  | Default                       | Purpose                                                                             |
| ------------------------- | ----------------------------- | ----------------------------------------------------------------------------------- |
| `PORT`                    | `4100`                        | Listen port                                                                         |
| `APP_WEBHOOK_URL`         | unset (no receipts are sent)  | Base URL of the app's webhooks; receipts go to `.../balloads`                       |
| `BALLOADS_WEBHOOK_SECRET` | unset (receipts are unsigned) | Signs receipts the way we assume BalloAds does                                      |
| `RECEIPT_DELAY_MS`        | `2000`                        | Delay before the SMS or WhatsApp delivery receipt                                   |
| `MOCK_AUTO_REPLY_MS`      | unset (no replies)            | After this delay, a WhatsApp send gets a signed `whatsapp.reply` from its recipient |
| `LIPILA_WEBHOOK_SECRET`   | unset (callbacks unsigned)    | Signs payment callbacks (E12-10) the way we assume Lipila does                      |
| `PAYMENT_DELAY_MS`        | `3000`                        | Delay before a payment is approved (or declined)                                    |

## Endpoints

| Endpoint                                                       | Behaviour                                                                                                                                                               |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health`                                                  | `{ "status": "ok", "service": "mock-integrations" }`, used by the container healthcheck                                                                                 |
| `POST /sms`, also `POST /v1/messaging/sms/send`                | `{ message, recipients[] }` returns `{ id, status: "QUEUED", ... }`; 2s later POSTs a receipt                                                                           |
| `POST /telephony/call`                                         | `{ to, from }` returns `{ callId, durationSeconds, ... }`, 60 to 360 seconds                                                                                            |
| `POST /chat/messages`                                          | `{ channel, text, url }` returns `{ messageId }`; 400 without a text                                                                                                    |
| `POST /accounting/customers`                                   | `{ externalRef, name }` returns `{ customerRef }`, the same one for the same `externalRef`                                                                              |
| `POST /accounting/invoices`                                    | `{ externalRef, customerRef, lines[], total }` returns `{ invoiceRef, status: "DRAFT" }`, once per `externalRef`                                                        |
| `POST /erp/orders`                                             | `{ externalRef, accountName, lineItems[] }` returns `ERP-xxxx` and echoes `lineItems`                                                                                   |
| `POST /espf/accounts`                                          | `{ externalRef, name, sector, services[] }` returns `ESPF-xxxx` and `status`; same ref, same id                                                                         |
| `GET /espf/accounts`, `GET /espf/accounts/:espfId`             | All accounts, or one; reads of one account alternate ACTIVE, SUSPENDED, ACTIVE                                                                                          |
| `POST /email/send`, also `POST /v1/messaging/email/send`       | `{ recipients[], subject?, templateId or htmlBody or message, variables? }` returns `{ messageId }`                                                                     |
| `POST /whatsapp/send`, also `POST /v1/messaging/whatsapp/send` | `{ message, subject, recipients[] }` returns `{ id: "wa_...", status: "QUEUED", ... }`; later POSTs a `whatsapp.status` receipt (and a reply with `MOCK_AUTO_REPLY_MS`) |
| `POST /api/v1/collections/mobile-money`                        | Lipila shape (E12-10): `{ referenceId, amount (whole kwacha), narration, accountNumber, currency }` returns `Pending`                                                   |
| `GET /api/v1/collections/check-status?referenceId=`            | The payment's current status: `Pending`, then `Successful` or `Failed` after `PAYMENT_DELAY_MS`                                                                         |

Payments: numbers ending 977000002 are declined and 977000003 are never approved (Lipila's
sandbox numbers); any other number is approved. When settled, the outcome is posted to the
request's `callbackUrl` (body field or header), or to `${APP_WEBHOOK_URL}/lipila` with the same
query when `APP_WEBHOOK_URL` is set; signed with `webhook-id`, `webhook-timestamp` and
`webhook-signature` when `LIPILA_WEBHOOK_SECRET` is set. Lipila's real wire format is
unverified (see the integrations spec, "Payments: Lipila").

A call comes back already completed; the app records the CALL event and its duration from this
response (E9-06), so the mock posts nothing for calls.

Errors are problem JSON (`application/problem+json`) with a `detail`, like BalloAds, for example
`400 { "detail": "At least one recipient is required." }`. Unknown routes return 404.

### BalloAds parity (SMS and email)

The SMS and email endpoints accept the BalloAds paths and request bodies and ignore the
`x-api-key` header, so the same adapter code works against the mock with only the base URL
changed (`INTEGRATIONS_URL` instead of `BALLOADS_API_URL`). BalloAds has not yet confirmed its
success bodies or its webhook (open questions in the spec), so these parts are **assumed** and
must be checked when E9-08 gets the answers:

- SMS success: `{ id, status: "QUEUED", message, recipients, createdAt }`
- Email success: `{ messageId, status: "QUEUED", recipients, createdAt }`
- Email recipients field: `recipients[]`, the same as SMS
- Delivery receipt: `POST ${APP_WEBHOOK_URL}/balloads` (the app's `/api/v1/webhooks/balloads`)
  with `{ event: "sms.status", id, status: "SENT", recipients, occurredAt }` and, when
  `BALLOADS_WEBHOOK_SECRET` is set, `x-balloads-signature: sha256=<HMAC-SHA256 of the raw body>`

A failed receipt (app down, no answer within 5s, non-2xx answer) is logged as
`sms.receipt_failed` and never stops the service. The service logs one JSON line per call to
stdout. State (ERP ids, eSPF accounts) is in memory and resets on restart.
