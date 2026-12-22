import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** First load of the rules (design system, "Empty, loading and error"). */
export default function Loading() {
  return (
    <>
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <LoaderPill label="Loading rules" />
        <GhostRows count={4} />
      </section>
    </>
  );
}
