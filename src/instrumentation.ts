/**
 * Runs once when the server starts. Starts the in-process job scheduler (E4-05) on the Node
 * runtime only; the scheduler itself decides whether jobs are enabled for this environment.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startScheduler } = await import("@/modules/intelligence/scheduler");
  startScheduler();
}
