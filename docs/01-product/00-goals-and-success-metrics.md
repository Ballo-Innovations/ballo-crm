# Goals and success metrics

This is the page to come back to when you are unsure whether a piece of work matters. It states
the problem we were given, the outcomes the solution must produce, and how we check each one.
Every ticket in `docs/04-delivery/03-tickets.csv` names the goal it serves in its `Goal` column.

If a change does not move one of the seven goals below, or enable one that does, do not build it.

BalloCRM is now a multi-tenant SaaS (ADR-005). The seven goals came from the hackathon challenge
the product was first built for, with Infratel as the first customer. They are kept word for
word, and they are what the product delivers for each customer organisation: read "the company"
below as "the customer organisation". G8, after them, is the enabler that lets many
organisations use the product at once without seeing each other's data.

**Submission deadline: 29 November 2026.** Day-by-day plan: `docs/04-delivery/02-sprint-plan.md`.

> Note (2 December 2026): the hackathon submission closed on 29 November 2026. The deadline, the
> project scorecard, the capability coverage table and the "Do not cut" section below are kept
> as the record of that submission; they are not the current plan.

## The problem (iHub Hackathon 2026, Challenge 2)

**Commercial Operations Automation & B2B CRM Intelligence Platform.**

The company needs one integrated, B2B-focused commercial operations system that manages customer
relationships, sales pipelines, account-based marketing, contract visibility, customer
intelligence and commercial performance analytics. Today that work is fragmented across
spreadsheets, emails, standalone systems and manual reports.

Without centralised commercial intelligence, five things suffer:

- Pipeline visibility
- Forecasting accuracy
- Cross-selling effectiveness
- Strategic account growth
- Customer journey tracking

Enterprise sales needs customer intelligence, sales visibility, forecasting and strategic account
management to raise conversion rates, customer retention and revenue.

## The solution

One system that holds every account, contact, deal, engagement and contract, with an intelligence
layer on top that tells a rep which opportunities to work, what to sell next, and why. Every
score, grade and recommendation shows the inputs behind it.

## The seven goals

These are the challenge's "Desired Impact" lines, word for word. Each has:

- **The product reports:** the numbers the app shows so the company can track the outcome.
- **Proven when:** checks we can run on the seeded app. `TC-nn` refers to
  `docs/05-qa/02-test-cases.md`.

We have no real customer data, so we do not claim real-world uplift (for example "win rate up
10%"). We prove that the product measures the outcome correctly and makes it visible.

### G1. Improve enterprise sales visibility

A manager or rep can see how much pipeline exists, where it sits and who owns it, without asking
anyone or opening a spreadsheet.

- **The product reports:** open pipeline (count, value, weighted value) by stage; win rate;
  stage-to-stage conversion; stale deals (no activity for more than 14 days); a ranked Focus
  List per rep.
- **Proven when:**
  - Leads stay separate from pipeline until converted (TC-10).
  - Dragging a card updates the stage, probability and column totals (TC-11); filters combine
    (TC-13).
  - Stage totals on the kanban equal the stage totals on the sales dashboard.
  - Executive KPIs equal a SQL spot-check on the seed (TC-50).
  - From `/dashboard`, any open deal is reachable in two clicks or fewer.
- **Tickets:** E1-01 to E1-05, E4-04, E4-06, E5-04, E6-05; lead engine E13-08, E13-16, E13-18, E13-24, E13-44, E13-48.

### G2. Improve strategic account management

Tier 1 and Tier 2 accounts have a known buying committee, a plan, and a record of how we have
engaged them.

- **The product reports:** committee coverage per opportunity (0 to 1, weights in the scoring
  spec); stance of each decision maker; engagement score per account (0 to 100); open playbook
  tasks per account.
- **Proven when:**
  - The committee map shows roles and stance, and a blocker is visible (TC-31).
  - Adding a technical buyer raises the score and updates the factor (TC-21).
  - Logging a data-centre tour adds 25 to the account's engagement score, capped at 100 (TC-30).
  - Playbook tasks persist (TC-32) and are generated from the gaps in a deal's grade.
  - ABM view in `/accounts` lists only Tier 1 and Tier 2 accounts.
- **Tickets:** E2-03, E3-01 to E3-05; lead engine E13-39, E13-42.

### G3. Strengthen pipeline forecasting

The forecast is built from scored, graded deals, and anyone can see why a deal counts.

- **The product reports:** opportunity score (0 to 100), maturity grade (Bronze, Silver, Gold,
  Platinum) and weighted value for every open deal; forecast per month as commit, best case and
  closed (definitions in `03-vsi-and-dashboards-spec.md`); score history per deal.
- **Proven when:**
  - The spec's worked example returns 58 / GOLD in a unit test and on the seeded deal (TC-20).
  - Platinum needs score of 75 or more, economic buyer engaged and budget confirmed (TC-22).
  - A deal with no activity for more than 30 days drops one grade, once (TC-23).
  - Commit is never above best case in any month (TC-53).
  - Every factor behind a score is listed with its direction in the explanation drawer.
- **Tickets:** E4-01, E4-02, E4-03, E4-05, E6-01.

### G4. Improve cross-selling opportunities

For every account, the product says which product to offer next, how likely adoption is, and why.

- **The product reports:** recommendations per account with adoption probability (0.05 to 0.95)
  and reasons; services and usage per account; whitespace value per sector (recommended products
  × list price).
- **Proven when:**
  - An account with colocation and no DRaaS gets a DRaaS recommendation with reasons (TC-40).
  - Logging a DRaaS demo raises that probability by 0.20 (TC-41).
  - A recommendation becomes a prefilled opportunity in one click (TC-42).
  - Narratives work with no LLM key, using the template fallback (TC-43).
  - All six rules and every modifier in the recommender spec have unit tests.
- **Tickets:** E2-04, E5-01, E5-02, E5-03, E10-02; lead engine E13-40.

### G5. Enhance customer intelligence

The product notices things a person would miss and says them in plain language.

- **The product reports:** an insights feed with at least six insight types; account health
  score and lifecycle stage; engagement by type per month; win rate for deals with a data-centre
  tour against deals without.
- **Proven when:**
  - The seeded feed shows at least six insight types, and dismissing one persists (TC-44).
  - Score history shows at least two points after changes (TC-24).
  - Health matches the formula in the scoring spec.
  - The tour-versus-no-tour chart matches a SQL spot-check on the seed.
- **Tickets:** E2-06, E3-06, E5-06, E6-04; lead engine E13-06, E13-07, E13-13, E13-15, E13-25, E13-28 to E13-30, E13-32, E13-35, E13-37, E13-38, E13-43, E13-45.

### G6. Reduce fragmented customer data

One customer record, one place for contracts, one log of every change, and one integration layer
to the systems around it.

- **The product reports:** Account 360 (profile, contacts and committee, services, timeline,
  contracts, recommendations); a contract repository with status; an audit log of every write; an
  integration log of every call to email, SMS, telephony, ERP and eSPF.
- **Proven when:**
  - Each of the six roles sees only what it is allowed to (TC-01 to TC-03); API keys work and
    revoked keys fail (TC-04).
  - A contract goes from template to signed PDF in storage (TC-60 to TC-63).
  - Every mutation writes an audit row with a before/after diff (TC-70).
  - Export and erase work and are audited (TC-71, TC-72).
  - An inbound email lands on the account timeline (TC-74); a won deal is pushed to the ERP
    adapter (TC-73); every adapter has a working test button.
  - `/openapi.json` is generated from the same zod schemas the app validates with.
- **Tickets:** E0-04 to E0-06, E1-06, E2-01, E2-02, E2-05, E7-01 to E7-05, E7-07, all of E8, all
  of E9; lead engine E13-03 to E13-05, E13-09 to E13-12, E13-14, E13-20 to E13-23, E13-26, E13-27, E13-46, E13-47.

### G7. Support revenue growth strategies

Leadership can see which sectors and accounts earn the most, which are growing, and where the
unsold revenue is.

- **The product reports:** the Vertical Sales Index (sector ARR, growth quarter on quarter and
  year on year, weighted pipeline, rank and rank movement, penetration); top accounts by ARR;
  whitespace matrix per sector; contracts due for renewal in 90, 60 and 30 days.
- **Proven when:**
  - Rank movement against the prior quarter is correct (TC-51).
  - The sector drilldown marks owned and recommended products with probability (TC-52).
  - The renewals page lists contracts ending within 90 days, each with a matching insight
    (TC-64).
  - VSI growth, rank movement and penetration have unit tests.
- **Tickets:** E5-05, E6-02, E6-03, E7-06; lead engine E13-17, E13-19, E13-31, E13-33, E13-34, E13-36, E13-41.

### G8. Run as a multi-tenant SaaS

Not one of the challenge's lines: an enabler added when the product became a SaaS (ADR-005). Any
B2B sales team can sign up, set the product up for its own business and use it, and no
organisation can read or change another's data.

- **The product reports:** per organisation: its name and the trial days left, in the app
  shell; its own stage names and win probabilities on the pipeline; its own product catalogue;
  a clear message when the plan's seats are all in use.
- **Proven when:**
  - Each module that reads or writes data has an `isolation.int.test.ts` that builds the same
    data in two organisations and shows that one cannot list, open or change the other's rows,
    and that the other's rows are unchanged afterwards (accounts, abm, cims, dashboards,
    engagement, integrations, intelligence, pipeline, search).
  - `src/lib/tenant-scope.test.ts`: every read, update and delete on a business table is
    filtered to the organisation, a caller cannot widen the filter by naming another
    organisation, creates are stamped (including records created inside a parent write), and
    user reads only see the organisation's members.
  - `src/modules/organisations/signup.int.test.ts`: sign-up creates the person, an organisation
    on a 14-day trial and an Admin membership; an email that already has an account is refused
    and nothing is created; one person can hold several organisations; a deactivated membership
    or a suspended organisation is not offered; the sixth user on Starter is refused.
  - `src/modules/onboarding/onboarding.int.test.ts`: Brutus's draft saves nothing until the
    admin confirms; one organisation's cached draft is never served to another; a setup that
    breaks the stage rules is refused; deals are scored with the organisation's own win
    probability and stage name; only an admin may change the stages.
  - `src/lib/auth-session.test.ts`: sign-in opens the organisation used last, skips a suspended
    organisation or a deactivated membership, and a token with no organisation is signed out.
  - `e2e/pricing.spec.ts`: the three plans show their kwacha prices and each button goes to the
    right place (TC-98).
  - Manual: TC-90 to TC-98 in `docs/05-qa/02-test-cases.md`.
- **Tickets:** E12-01 to E12-08 (built). E12-09 onward are the parts not built yet, listed in
  ADR-005.

### Enablers

E0 (foundations, except E0-04 to E0-06), E10 (data and QA, except E10-02), E11 (pitch) and the
lead engine's spec and schema (E13-01, E13-02) serve no single goal.
They exist so the seven goals can be built, proven and shown. They are marked `Enabler`.
E12 (SaaS) serves G8.

## Project scorecard

This is the hackathon scorecard, kept as it was; G8 is not counted in it.

The whole team is measured on these. Check them at the mid-point review and again 48 hours before
submission.

| #   | Metric                                                      | Target                                   | Where it is checked                   |
| --- | ----------------------------------------------------------- | ---------------------------------------- | ------------------------------------- |
| 1   | Challenge capabilities with a working screen                | 48 of 48 (table below)                   | Coverage slide; E11-01                |
| 2   | Goals with every "proven when" check passing                | 7 of 7                                   | This page; E10-05                     |
| 3   | P0 test cases passing on stage                              | 100%                                     | `docs/05-qa/02-test-cases.md`; E10-05 |
| 4   | Unit tests passing in CI                                    | 40 or more, including the 58 / GOLD case | E10-03                                |
| 5   | Page load on the full seed (dashboard, kanban, Account 360) | Under 1.5 s on the stage URL             | TC-80; E10-06                         |
| 6   | Pages usable at 390 px                                      | All                                      | TC-81; E10-07                         |
| 7   | Demo runs end to end with no manual database edit           | Under 8 minutes                          | E11-02                                |
| 8   | Demo runs with the network off                              | Yes                                      | TC-83; E11-05                         |
| 9   | Clean clone to seeded app                                   | Under 5 minutes                          | TC-82; E11-05                         |
| 10  | Dry-run judging score                                       | 90% or more, 48 hours before submission  | E11-03                                |

## Capability coverage

All 48 capabilities the challenge lists, and the tickets that deliver each. "Floor" is the lowest
priority among the tickets that make the capability visible at all; a `P1` or `P2` floor means the
capability disappears if those tickets are cut, so see "Do not cut without a fallback" below.

| Area                  | Capability                               | Tickets                 | Goal | Floor |
| --------------------- | ---------------------------------------- | ----------------------- | ---- | ----- |
| CRM & pipeline        | Lead management                          | E1-01, E1-02            | G1   | P0    |
|                       | Opportunity tracking                     | E1-03, E1-05            | G1   | P0    |
|                       | Account management                       | E2-01, E2-02            | G6   | P0    |
|                       | Sales pipeline visualization             | E1-04                   | G1   | P0    |
|                       | Forecast dashboards                      | E6-01                   | G3   | P0    |
|                       | Conversion analytics                     | E6-01 (win rate), E6-05 | G1   | P0    |
| B2B journey           | Enterprise account profiling             | E2-02                   | G6   | P0    |
|                       | Customer lifecycle visibility            | E2-01, E2-02, E2-06     | G5   | P0    |
|                       | Decision maker tracking                  | E2-03, E3-02            | G2   | P0    |
|                       | Customer engagement history              | E2-05, E1-06            | G6   | P0    |
| ABM                   | Strategic account mapping                | E3-03                   | G2   | P0    |
|                       | Buying committee tracking                | E3-02                   | G2   | P0    |
|                       | Personalised account engagement          | E3-04, E3-05            | G2   | P1    |
|                       | Opportunity scoring                      | E4-01, E4-02, E4-03     | G3   | P0    |
| VSI                   | Revenue ranking by sector                | E6-02                   | G7   | P0    |
|                       | Top account identification               | E6-04, E6-03            | G7   | P0    |
|                       | Growth opportunity tracking              | E5-05, E6-03            | G7   | P0    |
|                       | Revenue growth monitoring                | E6-02                   | G7   | P0    |
|                       | Sector performance analysis              | E6-03                   | G7   | P0    |
| Qualification         | Lead vs pipeline separation              | E1-01, E1-02            | G1   | P0    |
|                       | Deal qualification stages                | E1-03, E1-04            | G1   | P0    |
|                       | Weighted pipeline scoring                | E4-01, E1-04            | G3   | P0    |
|                       | Maturity grading (Bronze to Platinum)    | E4-01, E4-04, E4-05     | G3   | P0    |
| Cross-sell and upsell | Product recommendation engine            | E5-01, E5-03            | G4   | P0    |
|                       | Customer service usage analysis          | E2-04                   | G4   | P0    |
|                       | AI-assisted opportunity ranking          | E4-06, E5-04            | G1   | P0    |
|                       | Probability scoring for product adoption | E5-01                   | G4   | P0    |
| Experience            | Data Centre Tour attendance tracking     | E3-01                   | G2   | P0    |
|                       | Solution demo participation tracking     | E3-01                   | G2   | P0    |
|                       | Event participation history              | E3-01, E2-05            | G2   | P0    |
|                       | Experiential engagement analytics        | E3-06, E6-04            | G5   | P1    |
| Contracts             | Digital contract generation              | E7-01, E7-02, E7-07     | G6   | P0    |
|                       | Contract repository                      | E7-03                   | G6   | P0    |
|                       | Renewal tracking                         | E7-06                   | G7   | P0    |
|                       | E-signature workflows                    | E7-04, E7-05            | G6   | P0    |
|                       | PDF storage integration                  | E7-03                   | G6   | P0    |
| CIMS                  | Centralized customer database            | E0-03, E2-01            | G6   | P0    |
|                       | Single customer view                     | E2-02 to E2-05          | G6   | P0    |
|                       | API integration support                  | E8-03, E8-04            | G6   | P0    |
|                       | Role based access controls               | E0-05, E8-01            | G6   | P0    |
|                       | Audit logging                            | E0-06, E8-02            | G6   | P0    |
|                       | Data protection compliance               | E8-05                   | G6   | P1    |
| Integrations          | Email                                    | E9-03, E7-04            | G6   | P0    |
|                       | SMS                                      | E9-02, E9-04, E9-06     | G6   | P0    |
|                       | Telephone systems                        | E9-02, E9-04, E9-06     | G6   | P0    |
|                       | ERP systems                              | E9-02, E9-04, E9-05     | G6   | P0    |
|                       | eSPF integration (internal system)       | E9-02, E9-04, E9-07     | G6   | P0    |
|                       | API readiness                            | E8-03, E8-04            | G6   | P0    |

SMS, telephony, ERP and eSPF are mock adapters behind real interfaces. We say so on stage.

## Do not cut without a fallback

Three capabilities rest only on `P1` tickets. If the mid-point review cuts those tickets, the
fallback below must ship instead, or the coverage score drops below 48.

| Capability                        | P1 tickets   | Fallback if cut                                                             |
| --------------------------------- | ------------ | --------------------------------------------------------------------------- |
| Personalised account engagement   | E3-04, E3-05 | Read-only seeded account plan and playbook on the ABM row (cut-list item 3) |
| Experiential engagement analytics | E3-06, E6-04 | Keep the tour-versus-no-tour chart from E6-04; drop the rest                |
| Data protection compliance        | E8-05        | Consent flag shown on the account, plus the policy page; drop export/erase  |

Three more depend on a `P1` ticket for their best version:

- **Top account identification:** the top 10 accounts widget is in E6-04 (`P1`); the sector
  drilldown (E6-03, `P0`) only lists accounts per sector. If E6-04 is cut, keep the widget and
  drop its chart, or sort the accounts list by ARR by default.
- **Conversion analytics:** win rate is in E6-01 (`P0`). The funnel is in E6-05 (`P1`). If the
  sales dashboard is cut, the funnel moves to the executive dashboard.
- **Growth opportunity tracking:** the sector drilldown (E6-03, `P0`) uses the whitespace matrix
  from E5-05 (`P1`). If E5-05 is cut, the drilldown shows a table of recommendations instead.

## Known gap (closed by E17-04)

**Forecast accuracy.** The challenge names forecasting accuracy as a pain point. Since E17-04 a
snapshot of the forecast (commit, best case, closed and every open deal) is stored every week, and
the Forecast page shows, for the last quarter once it has closed, forecast accuracy: the value
closed in the quarter over the commit forecast in the first snapshot taken in its first 14 days. A
quarter with no such snapshot shows no figure. What changed compares any two snapshots.

## Using this page

- **Starting a ticket:** read the goal in the ticket's `Goal` column, then that goal's "proven
  when" list here. The ticket's acceptance criteria are the minimum; the goal is the point.
- **Reviewing a PR:** ask which "proven when" check the change makes pass, or keeps passing.
- **Something new comes up:** if it serves no goal, it waits.
- **Changing a goal, target or metric:** by PR to this page, agreed by all three developers.
