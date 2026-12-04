"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { takeSnapshotAction } from "@/modules/snapshots/actions";

/** Takes a forecast snapshot now (E17-04), for a manager who wants a fresh comparison. */
export function TakeSnapshotButton() {
  const [busy, start] = useTransition();
  const router = useRouter();
  return (
    <AppButton
      size="sm"
      variant="secondary"
      icon={Camera}
      loading={busy}
      onClick={() =>
        start(async () => {
          const res = await takeSnapshotAction().catch(() => null);
          if (!res?.ok) {
            notify.error(res?.error.message ?? "The snapshot wasn't taken. Try again.");
            return;
          }
          notify.success("Snapshot taken");
          router.refresh();
        })
      }
    >
      Take snapshot now
    </AppButton>
  );
}
