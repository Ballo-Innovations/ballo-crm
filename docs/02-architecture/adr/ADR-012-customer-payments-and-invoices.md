# ADR-012: Customer payments and invoices

- Status: accepted
- Date: 2026-12-14
- Tickets: E21-15, E21-16

## Context

Organisations that serve people (churches, schools, clinics, landlords) and small businesses
need to see what has been promised, ask for it by mobile money, and bill what was quoted. The
app already takes mobile money for its own plans (E12-10) through the payments adapter, with
the provider's callback treated as a hint and the provider asked for the truth.

## Decision

1. Four new tables, all per organisation: `Pledge` (what an account agreed to pay, how much and
   how often), `CustomerPayment` (one payment, requested by mobile money or recorded by hand),
   `Invoice` and `InvoiceLine`. They are separate from `Payment`, which is the organisation
   paying BalloCRM for its plan.
2. Collection reuses the payments adapter and the same rules as plan payments: the request is
   stored `PENDING`, the callback only names a reference, the provider is asked for the status,
   and a payment becomes `PAID` once, however many checks and callbacks arrive. The one webhook
   address serves both: a reference that is not a plan payment is looked up as a customer
   payment (`BCRM-C-...`).
3. Mobile money is kwacha and whole kwacha only, because that is what the provider takes. An
   organisation in another currency records payments by hand.
4. A payment that becomes paid gets a receipt number (`RCT-<year>-<n>`, per organisation), moves
   its pledge on one period from the date it was due, and is counted on its invoice.
5. An invoice is raised from an accepted quote (each quote line billed once at its total), from
   a signed contract (one line at its annual value) or by hand. It is numbered per organisation
   and year (`INV-<year>-<n>`), changes only while a draft, and its status follows its payments:
   paid in full is `PAID`, a removed payment makes it `SENT` again. Overdue and part paid are
   worked out, not stored.
6. The nightly job tells the account's owner about an overdue invoice, at most once a week.
7. Who may see or change a pledge, payment or invoice follows the account it is for.
8. The full mobile money number is kept only on the pledge, for the next request. A payment
   keeps the masked number.

## Consequences

- The menu gains a Payments item (Payments, Invoices) that stays when an organisation switches
  contracts or quotes off.
- Month totals are by UTC month, like the invoice and receipt numbers.
- Not built here: sending the invoice to the customer by email, a statement PDF, partial
  refunds, and tax beyond one rate per invoice.

## Customer portal (E21-17)

A `PortalLink` belongs to an account and, usually, one person on it. Its address holds a random
token; only the token's hash is stored, so the address is shown once. The page needs no session:
the token is looked up by hash, and everything after that is read through the tenant client of
the link's organisation, for the link's account only. It shows sent and paid invoices (never
drafts or void ones), paid payments, active pledges and contracts. Files on the account are not
shown: they are the organisation's working documents, and sharing one needs its own decision.
A signing link is offered only to the signer whose email matches the email the link was made
for (`emailAtIssue`), not the email the person can change through the portal, so a portal link
never reaches another signer's link. Changes a person makes to their own details are audited
with no actor and the names of the fields changed, never the values. An unknown, expired or
withdrawn link all read the same.
