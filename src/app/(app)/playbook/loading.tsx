import { GhostRows, LoaderPill } from "@/components/shared/page-states";

/** First load of the playbook (design system, "Empty, loading and error"). */
export default function Loading() {
  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">Playbook</h1>
      <section className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]">
        <LoaderPill label="Loading the playbook" />
        <GhostRows count={5} />
      </section>
    </>
  );
}
