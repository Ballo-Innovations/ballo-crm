import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** An account page on its way: the header shape, then ghost rows. */
export default function Loading() {
  return (
    <div className="flex flex-col gap-[22px]">
      <div className="flex items-center gap-4">
        <span className="bg-card size-16 animate-pulse rounded-full" />
        <span className="bg-card h-8 w-72 animate-pulse rounded-full" />
      </div>
      <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <span key={i} className="bg-card h-[92px] animate-pulse rounded-[20px]" />
        ))}
      </div>
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <LoaderPill label="Loading account" />
        <GhostRows count={4} />
      </section>
    </div>
  );
}
