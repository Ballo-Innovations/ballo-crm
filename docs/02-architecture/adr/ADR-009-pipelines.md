# ADR-009: Several pipelines in one organisation

**Status:** Accepted (2026-12-14). Extends ADR-005 and the stage settings of E12-17.

**Context:** An organisation had one list of stages. Real businesses sell in more than one way:
an insurer writes new policies and renews old ones, a contractor bids for tenders and sells
maintenance, a school admits students and raises sponsorship. Each moves through different
steps. Putting them on one board forces stage names that fit none of them, which is one of the
main reasons a general CRM does not feel made for a business.

**Decision:**

1. **A pipeline is data** (`Pipeline`): a key that never changes, a name and an order. Every
   organisation has the main pipeline (key `MAIN`), written by the same database trigger that
   writes its standard stages. It can be renamed, never deleted.
2. **A stage belongs to one pipeline** (`PipelineStage.pipelineKey`). Stage keys stay unique
   across the organisation, not per pipeline, so everything keyed by stage (scoring, forecast,
   stage history, labels) reads the organisation's whole stage list exactly as before.
3. **A deal carries its pipeline** (`Opportunity.pipelineKey`), set from the open stage it is
   in. Closing a deal keeps the pipeline it ran in.
4. **Won and lost are one pair of stages for the whole organisation.** A pipeline may call them
   something else (`Pipeline.wonName`, `lostName`): "Renewed" and "Lapsed" on a renewals
   pipeline. Their probabilities stay 1 and 0.
5. **One pipeline's view is a slice** of the whole list (`stagesOfPipeline`), in the same shape,
   so the board, the deal modal and the stage editor work on one pipeline with no change of
   their own. The board picks its pipeline from `?pipeline=`; a deal opened by its link shows
   on its own pipeline's board.
6. **Settings, Pipeline stages** lists the pipelines; an admin adds one (it starts with three
   starter stages), renames it, edits its stages, and deletes it while it has never held a deal.
7. **Plans limit how many pipelines** (`PLANS[plan].pipelines`): 2 on Starter, 10 on Growth, no
   limit on Enterprise.

**Consequences:** An organisation with one pipeline sees nothing new outside Settings. The
forecast, the funnel and the reports still cover every pipeline together; filtering them by
pipeline is a follow-up, as are moving a deal to another pipeline from its modal and choosing
the pipeline when a lead is converted (it lands in the main one). The scoring formula and its
worked example are untouched: a stage's win probability is read by stage key, whichever
pipeline holds it.
