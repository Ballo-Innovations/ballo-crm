# ADR-007: Any organisation works in its own words (industry packs, vocabulary, feature switches)

**Status:** Accepted (2026-12-06). Extends ADR-005.

**Context:** ADR-005 made BalloCRM a platform any B2B sales team can sign up to, with its own
stages, sectors, products, rules and custom fields. The screens still speak one industry:
"Account", "Opportunity", "Pipeline", "DC tour", buying committees, tiers and forecasts are
fixed in the code. A church, a school, an NGO or a clinic can sign up but has to translate the
app in their heads, and sees modules that mean nothing to them. The owner wants any
establishment, a church included, to find the app tailored to it.

**Decision:**

1. **Industry packs are data in code** (`src/modules/industry/packs.ts`). A pack names the
   words for each record type, relabels the fixed lists, switches off the features that do not
   fit, and proposes stages and sectors. `b2b` is the default and keeps today's words exactly.
   Packs: B2B sales, church or faith community, school, NGO or charity, clinic, real estate,
   professional services.
2. **Each organisation stores its pack, its own word changes and its switched-off features**
   (`Organisation.industryPack`, `vocabulary` JSON, `disabledFeatures`). The words the app uses
   are the pack's words with the organisation's own changes on top (`resolveVocabulary`, a pure
   function). Stored values never change: a deal is still an `Opportunity` row, `DC_TOUR` is still
   the engagement type; only what people read changes.
3. **The app reads words from one place.** Server code calls `getIndustryView`; client
   components `useVocabulary()` (loaded once in the app layout, like the locale). The menu,
   section headers, create buttons, drawers, label maps for the fixed lists, the glossary and
   Brutus's prompts all read from it. New UI copy that names a record type uses it.
4. **Feature switches hide, never delete.** A switched-off feature leaves the menu and the
   quick-add list, its pages answer not found and its panels are left out. Data stays and comes
   back when the feature is switched on. Scoring and its worked example are untouched.
5. **Onboarding starts from a pack.** The industry text suggests a pack (`matchPack`), the
   admin confirms or changes it, and the template setup uses the pack's stages and sectors, so
   a church gets a sensible setup even when Brutus is unavailable. Brutus is told the
   organisation's words.
6. **Settings, Industry & wording** lets an admin change pack, words and features at any time,
   audited. Applying a pack's stages and sectors is a separate, explicit step because it
   changes records' options.

**Consequences:** A copy change that names a record type must use the vocabulary or it will read
wrong for non-sales organisations. Accounts are still organisations or households with contacts
and deals still carry an amount (zero is allowed); a person-only customer model and non-money
goals are follow-ups, not part of this decision. Interface language (translation into other
languages) is out of scope: packs change words, not the language.

## Addendum (E20-11 to E20-15): any establishment, set up by Brutus

The packs are starting points, not the limit. An organisation no pack fits uses the `custom`
pack (neutral words) and keeps its own `kind` ("Football club", "Law firm") and words. Brutus
drafts the whole profile from the organisation's description, at onboarding and again from
Settings, Industry & wording: its kind, the word for each record type (including `sector`), list
labels, the features to switch off, its stages with their won and lost names, and its groups.

Brutus only drafts. Every word passes the same rules as an admin's own and is dropped when it
does not; unknown features and list values are ignored; an unknown base becomes the pack the
description suggests. The admin reviews every word and switch before anything is saved, and stages
and groups change only when applied. With Brutus down, the matched pack is the draft, so setup
never fails. Stored values (enums, stage keys, sector keys) never change.
