import { SectionHeader } from "@/components/shell/section-header";
import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** First load of the renewals page: the section's own header, then the tiles and rows. */
export default function Loading() {
  return (
    <>
      <SectionHeader />
      <section
        aria-busy="true"
        className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
      >
        <div aria-hidden className="grid grid-cols-2 gap-2 md:grid-cols-4 md:gap-2.5">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bg-soft flex flex-col gap-2 rounded-[18px] p-4">
              <span className="bg-line h-2.5 w-1/2 rounded" />
              <span className="bg-line h-4 w-2/3 rounded" />
              <span className="bg-line h-2 w-4/5 rounded" />
            </div>
          ))}
        </div>
        <LoaderPill label="Loading renewals" />
        <GhostRows count={6} />
      </section>
    </>
  );
}
