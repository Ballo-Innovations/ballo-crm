import { GhostRows } from "@/components/shared/page-states";

/** While the index loads: the heading and ghost rows where the table will be. */
export default function ForecastLoading() {
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Forecast</h1>
      <section
        aria-busy="true"
        aria-label="Loading the forecast"
        className="bg-card rounded-card p-4 md:p-[26px]"
      >
        <GhostRows count={6} />
      </section>
    </>
  );
}
