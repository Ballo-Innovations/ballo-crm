import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** First load of the Kit library (design system, "Empty, loading and error states"). */
export default function Loading() {
  return (
    <>
      <div className="bg-soft h-8 w-40 rounded-full" aria-hidden />
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <LoaderPill label="Loading the kit library" />
        <GhostRows count={5} />
      </section>
    </>
  );
}
