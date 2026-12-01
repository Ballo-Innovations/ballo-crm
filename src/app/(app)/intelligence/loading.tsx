import { GhostRows } from "@/components/shared/page-states";

/** While the feed loads: the page heading and ghost rows where the insights will be. */
export default function IntelligenceLoading() {
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Intelligence</h1>
      <section
        aria-busy="true"
        aria-label="Loading insights"
        className="bg-card rounded-card p-4 md:p-[26px]"
      >
        <GhostRows count={5} />
      </section>
    </>
  );
}
