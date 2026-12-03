import { SectionHeader } from "@/components/shell/section-header";
import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** First load of the contracts list. */
export default function Loading() {
  return (
    <>
      <SectionHeader />
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <LoaderPill label="Loading contracts" />
        <GhostRows count={6} />
      </section>
    </>
  );
}
