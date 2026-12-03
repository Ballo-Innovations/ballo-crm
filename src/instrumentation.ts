/**
 * Runs once when the server starts. Starts the in-process job scheduler (E4-05) on the Node
 * runtime only; the scheduler itself decides whether jobs are enabled for this environment.
 *
 * The import must sit inside a positive `=== "nodejs"` branch: webpack drops that branch from
 * the edge build, so Node-only modules the scheduler reaches (`node:crypto` through llm.ts) are
 * never bundled for edge. An early `return` for other runtimes does not get that treatment and
 * fails the build ("Reading from node:crypto is not handled by plugins").
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startScheduler } = await import("@/modules/intelligence/scheduler");
    startScheduler();
  }
}
