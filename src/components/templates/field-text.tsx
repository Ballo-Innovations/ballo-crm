import { Fragment } from "react";

import { cn } from "@/lib/utils";
import {
  filledParts,
  textParts,
  type FieldLabels,
  type MergeContext,
} from "@/modules/templates/service";

/** A personal field as a word chip ("First name"); dashed when the record has no value. */
export function FieldChip({
  children,
  missing = false,
  className,
}: {
  children: React.ReactNode;
  missing?: boolean;
  className?: string;
}) {
  return (
    <span
      title={missing ? "Not on this record yet" : undefined}
      className={cn(
        "mx-px inline-block rounded-full px-[7px] align-baseline text-[0.87em] leading-[1.55] font-semibold whitespace-nowrap select-none",
        missing ? "border-ink border-[1.5px] border-dashed" : "bg-card border-line border",
        className,
      )}
    >
      {children}
    </span>
  );
}

/** A message with its fields as word chips: never {{codes}}. */
export function FieldText({
  text,
  labels,
  chipClassName,
}: {
  text: string;
  labels: FieldLabels;
  chipClassName?: string;
}) {
  return (
    <>
      {textParts(text).map((p, i) =>
        p.kind === "text" ? (
          <Fragment key={i}>{p.text}</Fragment>
        ) : (
          <FieldChip key={i} className={chipClassName}>
            {labels[p.key]}
          </FieldChip>
        ),
      )}
    </>
  );
}

/**
 * A message filled in for one person: each value marked lightly so it reads as filled in, and a
 * field their record has no value for left as a dashed chip. "fields" shows the chips instead.
 */
export function FilledText({
  text,
  values,
  labels,
  mode = "filled",
}: {
  text: string;
  values: MergeContext;
  labels: FieldLabels;
  mode?: "filled" | "fields";
}) {
  if (mode === "fields") return <FieldText text={text} labels={labels} />;
  return (
    <>
      {filledParts(text, values).map((p, i) =>
        p.kind === "text" ? (
          <Fragment key={i}>{p.text}</Fragment>
        ) : p.kind === "value" ? (
          <span key={i} className="bg-ink/10 rounded-[5px] [box-decoration-break:clone] px-0.5">
            {p.text}
          </span>
        ) : (
          <FieldChip key={i} missing>
            {labels[p.key]}
          </FieldChip>
        ),
      )}
    </>
  );
}
