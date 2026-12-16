import { SectionHeader } from "@/components/shell/section-header";

const bone = "bg-soft animate-pulse rounded-full";

/** First load of the templates: the card's shape, with the rows still to come. */
export default function Loading() {
  return (
    <>
      <SectionHeader />
      <section
        aria-busy="true"
        aria-label="Loading templates"
        className="bg-card rounded-card flex flex-col gap-3.5 p-4 md:p-[26px]"
      >
        <div aria-hidden className="flex gap-1.5 overflow-hidden">
          {[58, 82, 88, 116].map((w) => (
            <span key={w} className={`${bone} h-9 shrink-0`} style={{ width: w }} />
          ))}
        </div>
        <div aria-hidden className="flex gap-2">
          <span className={`${bone} h-10 w-full sm:w-[280px]`} />
          <span className={`${bone} hidden h-10 w-24 sm:block`} />
          <span className={`${bone} hidden h-10 w-[118px] sm:block`} />
          <span className={`${bone} hidden h-10 w-24 sm:block`} />
        </div>
        <div aria-hidden className="flex flex-col gap-1.5">
          {Array.from({ length: 7 }, (_, i) => (
            <div
              key={i}
              className="bg-soft flex min-h-[66px] items-center gap-3.5 rounded-2xl px-4"
            >
              <span className="bg-card size-[34px] shrink-0 animate-pulse rounded-full" />
              <span className="flex min-w-0 flex-1 flex-col gap-2">
                <span
                  className="bg-card h-3 animate-pulse rounded-full"
                  style={{ width: `${18 + (i % 3) * 6}%` }}
                />
                <span
                  className="bg-card h-2.5 animate-pulse rounded-full"
                  style={{ width: `${48 + (i % 2) * 14}%` }}
                />
              </span>
              <span className="bg-card hidden h-6 w-[76px] animate-pulse rounded-full sm:block" />
              <span className="bg-card hidden h-3.5 w-[52px] animate-pulse rounded-full sm:block" />
              <span className="bg-card h-[22px] w-[58px] animate-pulse rounded-full" />
            </div>
          ))}
        </div>
      </section>
    </>
  );
}
