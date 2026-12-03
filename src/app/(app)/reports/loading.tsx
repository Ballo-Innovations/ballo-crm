import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** First load of the reports page. */
export default function Loading() {
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Reports</h1>
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <LoaderPill label="Loading reports" />
        <GhostRows count={6} />
      </section>
    </>
  );
}
