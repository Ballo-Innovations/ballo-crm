import { SectionHeader } from "@/components/shell/section-header";
import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** First load of the inbox: ghost conversations and a placeholder thread. */
export default function Loading() {
  return (
    <>
      <SectionHeader />
      <div className="flex min-h-[560px] flex-1 gap-4">
        <section className="bg-card rounded-card flex w-full flex-col gap-4 p-4 md:w-[300px] md:shrink-0">
          <LoaderPill label="Loading messages" />
          <GhostRows count={6} />
        </section>
        <section
          aria-hidden
          className="bg-card rounded-card hidden flex-1 flex-col justify-end gap-3 p-6 md:flex"
        >
          {["w-1/2", "ml-auto w-2/5", "w-3/5", "ml-auto w-1/3"].map((w) => (
            <div
              key={w}
              className={`bg-soft h-14 animate-pulse rounded-[18px] motion-reduce:animate-none ${w}`}
            />
          ))}
        </section>
      </div>
    </>
  );
}
