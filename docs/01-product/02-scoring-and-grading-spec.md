# Opportunity Scoring & Maturity Grading Spec

## Purpose

Turn raw CRM data into an explainable 0–100 **Opportunity Score**, a **Weighted Value**, and a **Maturity Grade** (Bronze / Silver / Gold / Platinum). Every number must be reproducible from the factors below and shown in the UI.

## Inputs

| Factor                           | Source                                    | Range                                                                                  |
| -------------------------------- | ----------------------------------------- | -------------------------------------------------------------------------------------- |
| Stage probability `p_stage`      | The organisation's stage list (below)     | Default: Qualify 10% · Discover 25% · Propose 50% · Negotiate 75% · Won 100% · Lost 0% |
| Buying committee coverage `c_bc` | Contacts linked to opportunity with roles | 0–1 (Economic buyer 0.4, Champion 0.3, Technical 0.2, Procurement 0.1)                 |
| Engagement score `e`             | EngagementEvents in last 90 days          | DC tour 25, Demo 20, Event 10, Meeting 8, Email replied 3; capped at 100               |
| Recency `r`                      | Days since last activity                  | 0–7d: 1.0 · 8–14: 0.8 · 15–30: 0.5 · >30: 0.2                                          |
| Deal size fit `s`                | Amount vs sector median                   | 0.5×–2× median → 1.0; outside → 0.7                                                    |
| Account health `h`               | Account lifecycle + open tickets          | Active 1.0 · Onboarding 0.9 · Prospect 0.8 · At-risk 0.5                               |
| Competitor present `k`           | Flag on opportunity                       | 1.0 none · 0.85 present                                                                |
| Budget confirmed `b`             | Flag                                      | 1.0 yes · 0.7 no                                                                       |

## Stages (per organisation, E12-17)

Each organisation owns its pipeline (`PipelineStage`; rules in the PRD, section 6.6):

- **Open stages:** an ordered list of at least two and at most ten. Each has a stable key, a
  name, a position (1 = first) and a win probability between 1% and 99% that never goes down
  from one position to the next. The organisation adds, renames, re-weights, reorders and
  removes its own open stages.
- **Won and lost:** exactly one each, always present, after every open stage. Won is 100% and
  lost is 0%; only their names can change. Their keys are fixed (`CLOSED_WON`, `CLOSED_LOST`).
- **Identity:** a deal names its stage by key. Renaming or moving a stage never changes its key,
  so deals, history and links keep pointing at the same stage.
- **Default list:** every organisation starts with Qualify 10%, Discover 25%, Propose 50% and
  Negotiate 75% (keys `QUALIFY`, `DISCOVER`, `PROPOSE`, `NEGOTIATE`), then Closed won and
  Closed lost.

Nothing in this spec depends on a stage's name or key, only on what the stage list says:

| Term             | Meaning                                                                        |
| ---------------- | ------------------------------------------------------------------------------ |
| `p_stage`        | The organisation's win probability for the deal's stage                        |
| Open deal        | A deal in any stage other than won and lost                                    |
| First open stage | The open stage at position 1: where a new deal starts unless one is chosen     |
| Last open stage  | The open stage at the highest position: the one before won (default Negotiate) |
| Stage order      | Open stages by position, then won; lost is not a step of the pipeline          |

The formula below is unchanged: `p_stage` is the organisation's probability for the deal's
stage. The worked example uses the default stages, where Negotiate is 75%.

## Score formula

```
base = 100 * p_stage
score = base
      * (0.6 + 0.4 * c_bc)      // committee coverage lifts up to full
      * (0.7 + 0.3 * e/100)     // engagement
      * r * s * h * k * b
score = clamp(round(score), 0, 100)
weighted_value = amount * p_stage * (0.8 + 0.4 * score/100)
```

Worked example (default stages): Negotiate (75) × committee 0.7 → 0.88 × engagement 60 → 0.88 × recency 1.0 × size 1.0 × health 1.0 × no competitor 1.0 × budget 1.0 = **58**.

## Grade thresholds

| Grade                                                 | Score | Additional rule                             |
| ----------------------------------------------------- | ----- | ------------------------------------------- |
| Platinum                                              | ≥ 75  | Economic buyer engaged AND budget confirmed |
| Gold                                                  | 55–74 | Champion identified                         |
| Silver                                                | 35–54 | -                                           |
| Bronze                                                | < 35  | -                                           |
| Grades downgrade one level if no activity in 30 days. |

## Scoring profiles (E22-07, ADR-011)

The formula above is the full one and is what a B2B organisation with every feature on gets.
An organisation whose work does not have one of the factors would be marked down for
something it can never fill in: a church has no buying committee, a clinic no confirmed budget.
A **scoring profile** says which of five factors are left out for an organisation:

| Factor                 | Left out when                                                  |
| ---------------------- | -------------------------------------------------------------- |
| Committee `c_bc`       | The buying committee feature is switched off, or the pack says |
| Competitor present `k` | The competitors feature is switched off, or the pack says      |
| Budget confirmed `b`   | The pack says                                                  |
| Deal size fit `s`      | The pack says                                                  |
| Account health `h`     | The pack says                                                  |

Stage, engagement and recency are in every profile. A factor that is left out multiplies by
1, is not listed in the explanation and is never suggested as a next step. The part of a grade
rule about a factor that is left out does not apply: with the committee left out, Gold needs
only its score, and Platinum needs only its score and a confirmed budget; with budget left out
as well, grades follow the score alone. The 30-day downgrade always applies.

With nothing left out the formula, the grade rules and the worked example (58 / Gold) are
exactly as above. Changing the pack or a feature rescores the organisation's open deals.

## Explanation payload (API)

```json
{
  "score": 58,
  "grade": "GOLD",
  "weightedValue": 412500,
  "factors": [
    { "key": "stage", "label": "Stage: Negotiate", "value": 0.75, "impact": "+" },
    {
      "key": "committee",
      "label": "Committee coverage 70% (no Technical buyer)",
      "value": 0.88,
      "impact": "-"
    },
    {
      "key": "engagement",
      "label": "Engagement 60/100 (DC tour, 2 demos)",
      "value": 0.88,
      "impact": "+"
    },
    { "key": "recency", "label": "Last activity 3 days ago", "value": 1.0, "impact": "+" }
  ],
  "nextBestActions": ["Add a technical stakeholder", "Confirm budget owner"]
}
```

The `stage` factor's label is the organisation's name for the stage ("Stage: Negotiate" on the
default stages).

## Recompute triggers

On any change to opportunity, its contacts, or an engagement event on its account. Nightly full recompute job. Store `scoreHistory` for trend sparkline. Saving the stage list rescores every open deal, because the probabilities feed the score.

## Account-level roll-ups

- **Account engagement score** = capped sum of its events (same weights).
- **Account health** = lifecycle × (1 – open escalations × 0.1).
