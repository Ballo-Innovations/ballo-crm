import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** First load of the renewals list (E7-06), so it does not borrow the Contracts title. */
export default function Loading() {
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Renewals</h1>
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <LoaderPill label="Loading renewals" />
        <GhostRows count={6} />
      </section>
    </>
  );
}
