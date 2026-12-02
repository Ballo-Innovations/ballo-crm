# Modules

One folder per business module; the folder is the ownership boundary
(`docs/02-architecture/01-architecture.md`).

| Module           | Owner | Epic   | Scope                                                                   |
| ---------------- | ----- | ------ | ----------------------------------------------------------------------- |
| `pipeline/`      | Dev A | E1     | Leads, opportunities, stages, Kanban.                                   |
| `accounts/`      | Dev A | E2     | Account 360, contacts, subscriptions.                                   |
| `abm/`           | Dev C | E3     | Buying committees, account plans, playbooks.                            |
| `engagement/`    | Dev C | E3     | Engagement events (DC tours, demos, events) and the unified timeline.   |
| `intelligence/`  | Dev B | E4, E5 | Scoring, grading, recommender, insights, LLM narration.                 |
| `dashboards/`    | Dev B | E6     | VSI, forecast, charts.                                                  |
| `contracts/`     | Dev C | E7     | Templates, PDF, e-sign, renewals.                                       |
| `cims/`          | Dev A | E8     | RBAC admin, audit log, API keys, data protection.                       |
| `integrations/`  | Dev C | E9     | Adapter interfaces, registry, mocks.                                    |
| `organisations/` | Dev A | E12    | Sign-up, memberships, organisation switching (ADR-005).                 |
| `onboarding/`    | Dev A | E12    | First-run setup: stage settings and products drafted by Brutus.         |
| `search/`        | Dev A | E8     | Global search.                                                          |
| `platform/`      | Dev A | E12    | Platform admin console: the one module that reads across organisations. |
| `leadgen/`       | Dev A | E13    | Lead engine: sources, run log, steps, review queue (lead engine spec).  |
| `tasks/`         | -     | E14    | Tasks and next steps on leads, deals and accounts; the My tasks page.   |
| `templates/`     | -     | E14    | Message templates with merge fields; the Insert template picker.        |
| `automation/`    | -     | E14    | "When this happens, do that" rules, their runs and the timed triggers.  |
| `pricing/`       | -     | E15    | Price rules and the pure quote-line pricing (spec 06).                  |

Each module exposes the same four files:

- `actions.ts` - server actions (`requireRole` -> zod parse -> `withAudit`)
- `queries.ts` - reads, including row-level filters
- `isolation.int.test.ts` - proves another organisation cannot read or change this module's data

All data access goes through `tenantDb(user.organisationId)` (`src/lib/tenant-db.ts`), never
plain `db`, except the platform lookups listed in `AGENTS.md` (ADR-005).

- `service.ts` - pure logic, unit-tested, no DB access
- `types.ts` - types and zod schemas

Routes live in `src/app/`; shared helpers in `src/lib/`; shadcn primitives in `src/components/ui/`.
