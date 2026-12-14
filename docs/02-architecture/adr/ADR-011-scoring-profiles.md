# ADR-011: A scoring profile says which factors apply

**Status:** Accepted (2026-12-14). Extends ADR-007 and the scoring spec.

**Context:** The opportunity score multiplies eight factors. Three of them come from B2B
selling: buying committee coverage, a competitor flag and a confirmed budget. An organisation
on the church, school or clinic pack has the buying committee switched off, so it can never
raise that factor, and every one of its scores is held at 60% of what it should be. Its grades
suffer twice, because Gold needs a champion and Platinum an engaged economic buyer.

**Decision:**

1. **A scoring profile is the list of factors left out** (`ScoringProfile.off`). Five may be:
   committee, deal size, account health, competitor and budget. Stage, engagement and recency
   are in every profile.
2. **The profile is derived, not stored** (`scoringProfileFor`): the factors the pack says do
   not apply (`IndustryPack.scoringOff`) plus the factor of every feature the organisation
   switched off (buying committee, competitors). An admin changes it by changing those.
3. **`computeScore` takes the profile as an optional input.** A factor left out multiplies by
   1, is not in the explanation and produces no next step. The part of a grade rule about a
   factor left out is met by default. The weights and thresholds are the spec's, unchanged.
4. **No profile means the full formula.** The B2B pack with every feature on has an empty
   profile, and a unit test holds the worked example (Negotiate, committee 0.7, engagement 60,
   58 / Gold) with no profile and with the empty one.
5. **Saving industry settings that change the profile rescores the open deals** at once; the
   nightly job and every other recompute read the organisation's profile.

**Consequences:** An organisation that had switched off the buying committee or competitors
sees its open deals' scores rise at their next recompute, which is the correction intended.
Changing a weight per organisation is out of scope: a profile only chooses factors. Forecast
and weighted value follow the score as before.
