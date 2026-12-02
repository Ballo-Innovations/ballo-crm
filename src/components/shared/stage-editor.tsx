"use client";

import { Info } from "lucide-react";

import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  OPEN_STAGES,
  STAGE_LABEL,
  type StageField,
  type StageSetting,
} from "@/modules/pipeline/types";

const fieldClass =
  "bg-soft focus:bg-card focus:border-ink h-11 w-full min-w-0 rounded-full border-[1.5px] border-transparent px-4 text-[15px] outline-none transition-colors aria-invalid:border-danger";

/** Messages by stage and field, e.g. `"PROPOSE.name"` (see `stageFieldErrors`). */
export type StageErrors = Record<string, string>;

/**
 * The six pipeline stages as an organisation sets them: each one's name, its win probability
 * and, for the four open stages, whether it is used. Onboarding and Settings, Pipeline stages
 * both edit with this, so the two screens cannot drift apart (ADR-005, E12-18).
 *
 * A rule's message shows under the field it is about. A stage that holds open deals cannot be
 * switched off: its switch is locked and the row says why.
 */
export function StageEditor({
  stages,
  onChange,
  errors = {},
  openDeals = {},
  disabled,
}: {
  stages: StageSetting[];
  onChange: (stage: StageSetting["stage"], change: Partial<StageSetting>) => void;
  errors?: StageErrors;
  /** Open deals held per stage; leave out where there cannot be any yet (onboarding). */
  openDeals?: Partial<Record<StageSetting["stage"], number>>;
  disabled?: boolean;
}) {
  return (
    <ul className="flex flex-col gap-2.5">
      {stages.map((s) => {
        const open = (OPEN_STAGES as readonly string[]).includes(s.stage);
        const standard = STAGE_LABEL[s.stage];
        const held = openDeals[s.stage] ?? 0;
        const locked = open && s.enabled && held > 0;
        const id = (part: string) => `stage-${s.stage}-${part}`;
        const error = (field: StageField) => errors[`${s.stage}.${field}`];
        const notes = (["name", "probability", "enabled"] as const).filter((f) => error(f));
        return (
          <li
            key={s.stage}
            data-testid={`stage-${s.stage}`}
            className="bg-main grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2.5 rounded-[22px] p-3 md:grid-cols-[1fr_130px_44px]"
          >
            <input
              aria-label={`Name of the ${standard.toLowerCase()} stage`}
              aria-invalid={error("name") ? true : undefined}
              aria-describedby={error("name") ? id("name-error") : undefined}
              value={s.name}
              maxLength={40}
              disabled={disabled}
              onChange={(e) => onChange(s.stage, { name: e.target.value })}
              className={cn(fieldClass, "col-span-2 md:col-span-1", !s.enabled && "opacity-55")}
            />
            {open ? (
              <label className="text-mute flex items-center gap-2 text-sm">
                <input
                  aria-label={`Win probability of ${s.name || standard}, percent`}
                  aria-invalid={error("probability") ? true : undefined}
                  aria-describedby={error("probability") ? id("probability-error") : undefined}
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={99}
                  disabled={disabled || !s.enabled}
                  value={Number.isNaN(s.probability) ? "" : Math.round(s.probability * 100)}
                  onChange={(e) =>
                    onChange(s.stage, {
                      probability: e.target.value === "" ? NaN : Number(e.target.value) / 100,
                    })
                  }
                  className={cn(fieldClass, "w-[84px] text-right tabular-nums disabled:opacity-50")}
                />
                % win
              </label>
            ) : (
              <span className="text-mute text-sm">
                {s.stage === "CLOSED_WON" ? "100% (won)" : "0% (lost)"}
              </span>
            )}
            {open ? (
              <Switch
                aria-label={`Use the ${s.name || standard} stage`}
                aria-invalid={error("enabled") ? true : undefined}
                aria-describedby={
                  [locked && id("locked"), error("enabled") && id("enabled-error")]
                    .filter(Boolean)
                    .join(" ") || undefined
                }
                className="justify-self-end"
                checked={s.enabled}
                disabled={disabled || locked}
                onCheckedChange={(enabled) => onChange(s.stage, { enabled })}
              />
            ) : (
              <span className="hidden md:block" />
            )}
            {notes.map((field) => (
              <p
                key={field}
                id={id(`${field}-error`)}
                data-testid={`stage-${s.stage}-${field}-error`}
                className="text-danger col-span-full flex items-start gap-1.5 px-2 text-[13px] font-medium"
              >
                <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                {error(field)}
              </p>
            ))}
            {locked && (
              <p
                id={id("locked")}
                data-testid={`stage-${s.stage}-locked`}
                className="text-mute col-span-full flex items-start gap-1.5 px-2 text-[13px]"
              >
                <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                {held === 1
                  ? "Holds 1 open deal, so it cannot be switched off. Move the deal to another stage first."
                  : `Holds ${held} open deals, so it cannot be switched off. Move them to another stage first.`}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}
