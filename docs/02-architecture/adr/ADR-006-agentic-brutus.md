# ADR-006: Brutus converses and acts through tools; figures only from tool results; every write confirmed

**Status:** Accepted (2026-12-03). Extends ADR-002.

**Context:** ADR-002 kept the model to narration over rule output. The Brutus island (E5-08)
answered with rules and templates only. Users want Brutus to answer anything about their own
records and to do things for them ("move this deal to Negotiate", "log a call"), without the
model ever seeing or changing more than the user could, and without making up figures.

**Decision:**

1. **The model converses and acts only through tools.** BalloCRM sends Brutus's `crm-agent-turn`
   task the message, the page context, the recent turns and a tool catalog; Brutus answers with
   read calls, one write to propose, or a reply. BalloCRM runs the loop (`src/modules/agent`).
2. **Tools are the app's own queries and mutations, run as the signed-in user.** Each tool wraps
   an existing query or mutation, so it goes through the same `requireRole`/`assertCan`, row
   filters, zod parsing and `withAudit` as the screen that does the same thing. The catalog
   leaves out what the user's role cannot do, and the mutation checks again when it runs.
   Brutus never touches the database and never sees another organisation.
3. **Figures only from tool results.** Every number and product in a final reply must appear
   in that turn's tool results (or the user's own message). `checkAgentReply` reuses the
   narrative checker (`checkFacts`). A failed check asks Brutus once more with the reason;
   a second failure falls back to a template built from the tools' own summary lines.
   Scores, grades, probabilities and recommendations still come only from the rules (ADR-002).
4. **Every write is confirmed by the user.** A write is never run on the model's say-so: Brutus
   proposes it, BalloCRM resolves the record names and shows a confirm card that says exactly
   what will change, and it runs only when the user taps Confirm. The proposal is signed with
   `AUTH_SECRET`, bound to the user and organisation, valid for ten minutes and single use, so
   Confirm runs exactly what the card showed. Cancel discards it.
5. **Never worse than before.** With `BRUTUS_API_KEY` unset, or on any Brutus error, timeout
   (20 s a call, 40 s a turn) or unreadable decision, the rule-based assistant (E5-08) answers.
   Tool rounds are capped at five; the last round tells Brutus to reply.

**Left out on purpose:** actions that change who is signed in (sign-up, switching or creating
an organisation, accepting an invitation, password reset), onboarding, contract signing (the
signer's link), CSV import (needs a file), stage settings, creating a user or an API key (a
password or secret would pass through the model), and exporting or erasing an account's data.

**Consequences:** Brutus can do anything a user can do in the app through the screens' own code
paths, with a human tap on every change and an audit row in the user's name. The model can
still word things badly, but cannot state a figure the records do not have, change a record the
user cannot change, or act without consent. A new user-facing mutation should get a tool in
`src/modules/agent/tools.ts` in the same PR.
