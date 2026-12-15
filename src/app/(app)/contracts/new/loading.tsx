import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** First load of the new-contract flow. */
export default function Loading() {
  return (
    <section className="bg-card rounded-card mx-auto flex w-full max-w-[760px] flex-col gap-4 p-4 md:p-[26px]">
      <LoaderPill label="Loading templates and accounts" />
      <GhostRows count={4} />
    </section>
  );
}
