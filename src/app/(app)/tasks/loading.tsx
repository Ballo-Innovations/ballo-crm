import { TasksHeading } from "./tasks-heading";

const ROWS = [3, 4, 2];

/** First load of the tasks (design system, "Empty, loading and error"): the agenda's shape. */
export default function Loading() {
  return (
    <>
      <TasksHeading />
      <section
        aria-busy="true"
        aria-label="Loading tasks"
        className="bg-card rounded-card flex flex-col p-4 md:p-[26px]"
      >
        <span role="status" className="sr-only">
          Loading tasks
        </span>
        <div className="mb-4 flex items-center gap-3">
          <Bone className="h-3.5 w-[54px]" />
          <Bone className="h-2 w-[200px]" />
          <Bone className="h-3 w-[90px]" />
        </div>
        <div className="mb-3.5 flex gap-1.5 overflow-hidden">
          {[56, 74, 80, 98, 96, 84].map((w) => (
            <Bone key={w} className="h-9 shrink-0" style={{ width: w }} />
          ))}
        </div>
        <Bone className="mb-1 h-10 w-full max-w-[320px]" />
        {ROWS.map((n, g) => (
          <div key={g} className="mt-[18px] flex flex-col gap-1.5">
            <Bone className="mb-2 ml-1 h-3.5 w-24" />
            {Array.from({ length: n }, (_, i) => (
              <div
                key={i}
                className="bg-soft flex min-h-[62px] items-center gap-3.5 rounded-2xl px-4"
              >
                <Bone soft className="size-6 shrink-0" />
                <Bone soft className="size-8 shrink-0 max-[720px]:hidden" />
                <span className="flex flex-1 flex-col gap-[7px]">
                  <Bone soft className="h-3" style={{ width: `${38 + (i % 3) * 11}%` }} />
                  <Bone soft className="h-2.5" style={{ width: `${22 + (i % 2) * 12}%` }} />
                </span>
                <Bone soft className="h-6 w-[100px] shrink-0" />
                <Bone soft className="h-6 w-[72px] shrink-0 max-[720px]:hidden" />
              </div>
            ))}
          </div>
        ))}
      </section>
    </>
  );
}

/** A grey placeholder in the shape of what is coming. */
function Bone({
  className,
  style,
  soft,
}: {
  className?: string;
  style?: React.CSSProperties;
  soft?: boolean;
}) {
  return (
    <span
      aria-hidden
      style={style}
      className={`${soft ? "bg-card" : "bg-soft"} block animate-pulse rounded-full ${className ?? ""}`}
    />
  );
}
