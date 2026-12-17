import { SectionHeader } from "@/components/shell/section-header";
import { GhostRows, LoaderPill } from "@/components/shared/page-states";

export default function Loading() {
  return (
    <>
      <SectionHeader />
      <div aria-hidden className="flex items-center gap-2.5">
        <span className="bg-card h-11 w-[300px] max-w-full animate-pulse rounded-full" />
      </div>
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <LoaderPill label="Loading campaigns" />
        <div aria-hidden className="flex gap-1.5 overflow-hidden">
          {[56, 96, 104, 74, 92].map((w) => (
            <span
              key={w}
              className="bg-soft h-9 shrink-0 animate-pulse rounded-full"
              style={{ width: w }}
            />
          ))}
        </div>
        <GhostRows count={5} />
      </section>
    </>
  );
}
