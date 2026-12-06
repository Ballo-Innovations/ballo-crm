import { SectionHeader } from "@/components/shell/section-header";
import { GhostRows } from "@/components/shared/page-states";

/** While the board loads: the heading, the briefing and week strip as blocks, ghost rows. */
export default function IntelligenceLoading() {
  return (
    <>
      <SectionHeader />
      <div aria-busy="true" aria-label="Loading insights" className="flex flex-col gap-4">
        <div className="rounded-card h-[168px] animate-pulse bg-[#0d0d0d]" />
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-card rounded-card h-[104px] animate-pulse" />
          ))}
        </div>
        <section className="bg-card rounded-card p-4 md:p-[26px]">
          <GhostRows count={5} />
        </section>
      </div>
    </>
  );
}
