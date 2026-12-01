import { GhostRows } from "@/components/shared/page-states";

/** While the ranking loads: the page heading and ghost rows where the list will be. */
export default function FocusLoading() {
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Focus List</h1>
      <section
        aria-busy="true"
        aria-label="Loading the Focus List"
        className="bg-card rounded-card p-4 md:p-[26px]"
      >
        <GhostRows count={5} />
      </section>
    </>
  );
}
