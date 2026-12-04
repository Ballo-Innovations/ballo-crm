import { SectionHeader } from "@/components/shell/section-header";
import { GhostRows } from "@/components/shared/page-states";

/** While the index loads: the heading and ghost rows where the table will be. */
export default function ForecastLoading() {
  return (
    <>
      <SectionHeader />
      <section
        aria-busy="true"
        aria-label="Loading the forecast"
        className="bg-card rounded-card p-4 md:p-[26px]"
      >
        <GhostRows count={6} />
      </section>
    </>
  );
}
