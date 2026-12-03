import { SectionHeader } from "@/components/shell/section-header";
import { GhostRows } from "@/components/shared/page-states";

/** While the figures load: the heading and ghost rows where the dashboard will be. */
export default function DashboardLoading() {
  return (
    <>
      <SectionHeader />
      <section
        aria-busy="true"
        aria-label="Loading the dashboard"
        className="bg-card rounded-card p-4 md:p-[26px]"
      >
        <GhostRows count={4} />
      </section>
    </>
  );
}
