# ADR-002: Rules-based scoring with LLM narration, cached

**Status:** Accepted
**Context:** No historical data for ML. Judges value explainability. Live LLM calls risk failing on demo day.
**Decision:** Deterministic scoring/recommendation engine (pure functions, unit-tested). LLM generates narratives only; outputs cached in `AiArtifact`; template fallback.
**Provider (Nov 2026):** narratives go through Brutus, the Ballo AI hub, not a model API directly. They use Brutus's `crm-narrative` task (E5-07), which takes the rule output as a list of facts and refuses its own reply when it has a number or product the facts do not have; `acceptNarrative` still checks every reply here. BalloCRM signs in with its own Brutus key, which opens the task gateway for `productId: ballocrm` only.
**Consequences:** Fully offline demo; "AI" claims are honest ("AI-assisted ranking and narrative"); upgrade path to ML documented in roadmap.
