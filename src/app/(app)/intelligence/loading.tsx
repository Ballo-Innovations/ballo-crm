import { SectionHeader } from "@/components/shell/section-header";
import { GhostRows } from "@/components/shared/page-states";

/** While the feed loads: the page heading and ghost rows where the insights will be. */
export default function IntelligenceLoading() {
  return (
    <>
      <SectionHeader />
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
