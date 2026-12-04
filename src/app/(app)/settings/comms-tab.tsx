"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ErrorState, GhostRows } from "@/components/shared/page-states";
import { PillField } from "@/components/shared/pill-field";
import { saveCommsRulesAction } from "@/modules/campaigns/actions";
import type { CommsRules } from "@/modules/campaigns/settings";

export function CommsLoading() {
  return (
    <section className="bg-card rounded-card p-4 md:p-[26px]">
      <GhostRows count={4} />
    </section>
  );
}

/** Settings > Messaging rules: the limits every campaign and sequence keeps to. */
export function CommsTab({ rules }: { rules: CommsRules | "error" }) {
  const router = useRouter();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, start] = useTransition();

  if (rules === "error")
    return (
      <section className="bg-card rounded-card p-4 md:p-[26px]">
        <ErrorState title="Couldn't load the messaging rules" onRetry={() => router.refresh()} />
      </section>
    );

  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const input = Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
    start(async () => {
      const res = await saveCommsRulesAction(input);
      if (res.ok) {
        setErrors({});
        notify.success("Messaging rules saved");
        router.refresh();
        return;
      }
      setErrors(res.error.fields ?? {});
      if (!res.error.fields) notify.error(res.error.message);
    });
  }

  return (
    <section
      aria-labelledby="comms-rules"
      className="bg-card rounded-card flex flex-col gap-3 p-4 md:p-[26px]"
    >
      <h2 id="comms-rules" className="text-lg font-semibold">
        Messaging rules
      </h2>
      <p className="text-mute text-sm">
        Every campaign and sequence keeps to these. Messages that fall outside them wait for the
        next allowed time; they are not dropped.
      </p>
      <form
        aria-label="Messaging rules"
        onSubmit={submit}
        noValidate
        className="grid grid-cols-1 gap-x-4 md:grid-cols-2"
      >
        <PillField
          name="quietStart"
          label="Quiet hours start (hour, 0 to 23)"
          type="number"
          inputMode="numeric"
          min={0}
          max={23}
          defaultValue={String(rules.quietStart)}
          help="No messages go out from this hour, local time."
          error={errors.quietStart}
        />
        <PillField
          name="quietEnd"
          label="Quiet hours end (hour, 0 to 23)"
          type="number"
          inputMode="numeric"
          min={0}
          max={23}
          defaultValue={String(rules.quietEnd)}
          help="Sending starts again at this hour."
          error={errors.quietEnd}
        />
        <PillField
          name="dailyLimit"
          label="Messages a day, at most"
          type="number"
          inputMode="numeric"
          min={1}
          defaultValue={String(rules.dailyLimit)}
          help="The rest go out the next working day."
          error={errors.dailyLimit}
        />
        <PillField
          name="capDays"
          label="Days between campaign messages to one person"
          type="number"
          inputMode="numeric"
          min={0}
          max={30}
          defaultValue={String(rules.capDays)}
          help="Anyone messaged more recently is left out. 0 turns this off."
          error={errors.capDays}
        />
        <PillField
          name="approvalOver"
          label="A manager approves sends to more than"
          type="number"
          inputMode="numeric"
          min={1}
          defaultValue={String(rules.approvalOver)}
          help="People. Managers and admins send without approval."
          error={errors.approvalOver}
        />
        <label className="mt-6 flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            name="templateApproval"
            defaultChecked={rules.templateApproval}
            className="accent-ink mt-0.5 size-4"
          />
          <span>
            <span className="block font-semibold">Templates need approval</span>
            <span className="text-mute">
              A new or changed template is used only after a manager approves it.
            </span>
          </span>
        </label>
        <div className="mt-4 md:col-span-2">
          <AppButton type="submit" loading={saving}>
            Save rules
          </AppButton>
        </div>
      </form>
    </section>
  );
}
