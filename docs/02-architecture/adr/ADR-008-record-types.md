# ADR-008: An organisation defines its own record types

**Status:** Accepted (2026-12-14). Extends ADR-005 and ADR-007.

**Context:** ADR-007 lets any organisation rename the built-in records and switch off what it
does not use. That changes the words, not the shape: an insurer still has nowhere to keep a
policy, an estate agent a listing, a farmer support programme a plot, a freight forwarder a
shipment. Benchmarked against the CRMs built for one industry, the missing domain record is the
largest gap. Custom fields (E18-03) add columns to leads, accounts, contacts and deals; they do
not add a new kind of thing.

**Decision:**

1. **A record type is data** (`RecordType`): a name for one and for many, a key that is its
   address (`/records/<key>`) and never changes, the built-in records it may be linked to
   (account, contact, deal) and its fields. An admin defines them in Settings, Record types.
2. **Its fields live on the type as JSON**, in order: key, label, type, choices, required. The
   field types are the custom fields' own (`CustomFieldType`), and values are checked, shown and
   filtered by the same pure functions (`customfields/service.ts`). A field's key and type never
   change; a field left out of a save is removed and its values deleted, after a confirmation.
3. **A record is one row** (`CustomRecord`): its type, a name, optional links, and its values as
   JSON keyed by field key. A record linked to a person or a deal also carries their account.
4. **Who sees a record follows the account.** A record with an account is seen and edited by
   whoever may see and edit that account (`accountReadFilter`, `canEditRecord`); a record linked
   to nothing is seen by everyone who may see records and edited by managers, admins and the
   person who added it. The organisation boundary is `tenantDb`, as everywhere.
5. **The app shows them where the work is.** Each active type is a page in the menu (one type
   names the menu item; several sit as tabs under Records) with search, filters on choice and
   yes/no fields, and the detail modal. The account and deal pages list the linked records by
   type and add one already linked.
6. **Plans limit how many types** an organisation defines (`PLANS[plan].recordTypes`): 3 on
   Starter, 15 on Growth, no limit on Enterprise.
7. **A type that holds records is archived, not deleted**: it leaves the menu and its records
   are kept. Only an empty type is deleted.

**Consequences:** Record values are JSON, so reports and the REST API do not see them yet;
both are follow-ups, as are CSV import and export, records in global search, and a person's
records in a data protection export. Industry packs can now carry record types as data (E22-06).
Scoring, forecasting and the worked example are untouched: a record type is not a deal.
