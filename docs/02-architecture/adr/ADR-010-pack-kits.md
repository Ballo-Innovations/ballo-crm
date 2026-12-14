# ADR-010: An industry pack brings a kit, not only words

**Status:** Accepted (2026-12-14). Extends ADR-007, ADR-008 and ADR-009.

**Context:** ADR-007 made a pack the words, the switched-off features, the stages and the
sectors of one kind of establishment. With record types (ADR-008) and several pipelines
(ADR-009) an organisation can now build the rest by hand: an insurer can define Policy and
Claim and add a renewals pipeline. Asking every new customer to do that is the difference
between a CRM that can be made to fit and one that already does. There were also no packs for
nine of the industries the product is sold to.

**Decision:**

1. **Nine more packs:** banking and lending, insurance, retail and wholesale trade, mining,
   agriculture, construction, trade and logistics, media and advertising, hospitality and
   travel. Technology companies are served by the B2B pack. Each has its words, list labels,
   switched-off features, stages, sectors and the keywords that suggest it.
2. **Every pack has a kit** (`src/modules/industry/kits.ts`), data only: record types with
   their fields, custom fields on the built-in records, at most one extra pipeline, automations,
   message templates and reports, all in that industry's words. The custom pack's kit is empty.
3. **A kit is sized for the Starter plan** (3 record types, 10 custom fields, 2 pipelines), and a
   unit test holds every kit to it and checks every item against the input rules of the module
   that will create it.
4. **An admin applies the parts they pick** in Settings, Industry and wording. Each item is
   created through its own module's write (`createRecordType`, `createCustomField`,
   `createPipeline`, `addStarterRules`, `addStarterTemplates`, `createReport`), so it gets the
   same checks, plan limits and audit entry as one added by hand.
5. **Applying only adds.** An item the organisation already has under the same name is left as
   it is, so applying twice adds nothing; a plan limit stops that part and is reported, the other
   parts still apply. Automations arrive switched off. Reports are saved for the admin who
   applied the kit and shared with the organisation.
6. **Replacing the stages or sectors stays a separate, confirmed choice**, now off by default,
   and replaces the main pipeline's stages only.

**Consequences:** Onboarding still drafts its own stages, fields and figures with Brutus and
does not apply a kit; offering the kit at the end of onboarding is a follow-up. Kits are code,
so changing one is a release; an organisation changes what it applied in each part's own
settings. Kit automations use only the actions that need nothing of the organisation's own
(a task for the owner, a notification), never a named user or template.
