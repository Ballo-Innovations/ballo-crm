import { SectionHeader } from "@/components/shell/section-header";
import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** First load of the accounts list: ghost rows (design system, "Empty, loading and error"). */
export default function Loading() {
  return (
    <>
      <SectionHeader />
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <LoaderPill label="Loading accounts" />
        <GhostRows count={6} />
      </section>
    </>
  );
}
