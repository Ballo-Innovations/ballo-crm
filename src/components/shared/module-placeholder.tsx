import { primaryNav } from "@/lib/site";

/**
 * Body of a module that is not built yet. Each module's first ticket replaces it. Users see what
 * is coming, not the epic or spec path (those stay in src/lib/site.ts for the team).
 */
export function ModulePlaceholder({ href }: { href: string }) {
  const item = primaryNav.find((entry) => entry.href === href);
  if (!item) return null;

  return (
    <>
      <h1 className="text-[26px] font-bold tracking-tight">{item.title}</h1>
      <section className="bg-card rounded-card p-[26px]">
        <h2 className="text-[22px] font-semibold">Coming soon</h2>
        <p className="text-mute mt-1.5 text-[15px]">{item.summary}</p>
      </section>
    </>
  );
}
