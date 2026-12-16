"use client";

import { CircleAlert, RefreshCw } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";

import { TasksHeading } from "./tasks-heading";

/** The tasks could not load: say so calmly and offer to try again. */
export default function TasksError({ reset }: { error: Error; reset: () => void }) {
  return (
    <>
      <TasksHeading />
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <div role="alert" className="flex flex-col items-center gap-2 px-5 py-11 text-center">
          <span className="bg-soft text-danger mb-1.5 grid size-14 place-items-center rounded-full">
            <CircleAlert aria-hidden className="size-[22px]" />
          </span>
          <h2 className="text-lg font-semibold">Couldn&apos;t load your tasks</h2>
          <p className="text-mute max-w-[420px] text-sm leading-normal">
            Your data is safe. This is usually a dropped connection, so try again in a moment.
          </p>
          <AppButton icon={RefreshCw} className="mt-2" onClick={reset}>
            Try again
          </AppButton>
        </div>
      </section>
    </>
  );
}
