import { SectionHeader } from "@/components/shell/section-header";
import { GhostRows } from "@/components/shared/page-states";

/** While the insights load: the heading and ghost rows, like the other dashboard tabs. */
export default function IntelligenceLoading() {
  return (
    <>
      <SectionHeader />
      <section
        aria-busy="true"
        aria-label="Loading insights"
        className="bg-card rounded-card p-4 md:p-[26px]"
      >
        <GhostRows count={4} />
      </section>
    </>
  );
}
