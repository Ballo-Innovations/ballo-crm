"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { ListChecks } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { generatePlaybookAction } from "@/modules/intelligence/actions";

/**
 * "Generate from deal gaps" (E3-05): adds a playbook task for each next best action of the
 * account's open deals. Tasks already on the playbook are kept as they are.
 */
export function GeneratePlaybookButton({ accountId }: { accountId: string }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  return (
    <AppButton
      variant="tertiary"
      size="sm"
      icon={ListChecks}
      loading={busy}
      onClick={() =>
        start(async () => {
          const res = await generatePlaybookAction(accountId);
          if (!res.ok) {
            notify.error(res.error.message);
            return;
          }
          notify.success(
            res.data.added === 0
              ? "The playbook already covers every gap"
              : `${res.data.added} ${res.data.added === 1 ? "task" : "tasks"} added to the playbook`,
          );
          router.refresh();
        })
      }
    >
      Generate from deal gaps
    </AppButton>
  );
}
