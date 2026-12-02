# Pitch Deck (E11-01)

The 12-slide deck for the 8-minute pitch, built from
[01-pitch-deck-outline.md](01-pitch-deck-outline.md) and the
[demo script](02-demo-script.md).

**Deck:** https://claude.ai/artifact/NRcFnHHJsVBafht64mHAw4 (a Claude Slides deck: present it in
the browser, or download it as PowerPoint or PDF from its Share menu). It is private until its
owner shares it from the Share menu.

## Slides

| #   | Slide                 | Shows                                                                      | Source                                                         |
| --- | --------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------- |
| 1   | Title                 | BalloCRM, the one-line promise, team names, dashboard screenshot           | Outline slide 1                                                |
| 2   | The problem           | The challenge's own quote and its five pain points                         | `docs/01-product/00-goals-and-success-metrics.md`, The problem |
| 3   | What we built         | Nine modules around the intelligence layer                                 | `src/modules/`                                                 |
| 4   | Live demo             | Dark slide; the demo flow is in the speaker notes                          | `02-demo-script.md`                                            |
| 5   | How grading works     | Score formula, grade thresholds, worked example, Score tab screenshot      | `docs/01-product/02-scoring-and-grading-spec.md`               |
| 6   | How recommendations   | The six rules, modifiers and clamp, a real recommendation card             | `docs/01-product/04-cross-sell-recommender-spec.md`            |
| 7   | Coverage matrix       | 43 of 48 capabilities live, each area mapped to its screen                 | Goals doc, Capability coverage, checked against merged PRs     |
| 8   | Integrations and CIMS | Adapters, open API, roles, audit and data protection, audit log screenshot | `docs/02-architecture/`                                        |
| 9   | Engineering quality   | Test counts, coverage, stack, CI, one-command setup                        | The repo on 2 December 2026                                    |
| 10  | Impact for Infratel   | The seven goals, each measured in the app                                  | Goals doc, The seven goals                                     |
| 11  | Roadmap               | Contracts, eSPF, live email and SMS, forecast accuracy, ML, mobile         | Outline slide 11 and the goals doc's Known gap                 |
| 12  | Try it                | Demo URL, login, repo link, QR placeholder                                 | Seed data (`prisma/seed-data.ts`)                              |

## Screenshots

All screenshots are from the seeded dev environment
(https://dev-hackerthon-crm.balloinnovations.com) on 2 December 2026, at 1440 x 900, signed in as
`chanda@compass.zm` (manager) and, for Settings, `admin@compass.zm`: executive dashboard, pipeline
deal Score tab (GridLine Power Distribution, Silver 36), Zambezi Commercial Bank's Recommended
next, and the Settings audit log.

## Still to do before the pitch

- **Team names** on slide 1 (placeholder `[Team names]`).
- **Repo QR code** on slide 12 (placeholder box). It should point at
  https://github.com/Ballo-Innovations/ballo-crm.
- **Contracts.** The `/contracts` page says "Not built yet" (Epic E7). Slides 3, 7 and 11 say
  Contracts is in build. When E7 merges, update slide 7 to 48 of 48 and retake screenshots. The
  demo script's contract steps (3:30 to 4:10) cannot run on dev until then.
- **Production URL.** Slide 12 uses the dev URL because prod is not live yet. Swap it when it is.
- **Timing.** Rehearse deck plus demo against the 8-minute limit.
