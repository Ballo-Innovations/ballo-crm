import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** First load of a contract's page: the banner's shape, then the sheet. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-[22px]">
      <div className="bg-ink/90 h-[260px] animate-pulse rounded-[30px]" />
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <LoaderPill label="Loading the contract" />
        <GhostRows count={6} />
      </section>
    </div>
  );
}
