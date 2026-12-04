/**
 * Runs once when the server starts. Starts the in-process job schedulers on the Node runtime
 * only: the nightly recompute (E4-05), the lead sources (E13-04) and the comms tick (campaigns and sequences). Each decides whether jobs
 * are enabled for this environment.
 *
 * The imports must sit inside a positive `=== "nodejs"` branch: webpack drops that branch from
 * the edge build, so Node-only modules the schedulers reach (`node:crypto` through llm.ts) are
 * never bundled for edge. An early `return` for other runtimes does not get that treatment and
 * fails the build ("Reading from node:crypto is not handled by plugins").
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScheduler } = await import("@/modules/intelligence/scheduler");
    startScheduler();
    const { startLeadSourceScheduler } = await import("@/modules/leadgen/scheduler");
    startLeadSourceScheduler();
    const { startCommsScheduler } = await import("@/modules/campaigns/scheduler");
    startCommsScheduler();
  }
}
