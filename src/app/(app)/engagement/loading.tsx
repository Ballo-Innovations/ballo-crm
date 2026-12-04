import { SectionHeader } from "@/components/shell/section-header";
import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** First load of the chart and the event log: a placeholder and ghost rows (design system, "Empty, loading and error"). */
export default function Loading() {
  return (
    <>
      <SectionHeader />
      <section
        aria-label="Loading the engagement chart"
        className="bg-card rounded-card p-4 md:p-[26px]"
      >
        <div className="bg-soft h-[240px] animate-pulse rounded-[18px] motion-reduce:animate-none" />
      </section>
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <LoaderPill label="Loading engagement" />
        <GhostRows count={6} />
      </section>
    </>
  );
}
