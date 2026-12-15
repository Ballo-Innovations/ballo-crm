import { CircleAlert, CircleCheck, CircleHelp } from "lucide-react";

import type { Check, DomainReport } from "@/modules/mailsync/sending";
import { PROVIDER_NAME } from "@/modules/mailsync/sending";

const LABEL: Record<Check["state"], string> = {
  ok: "In place",
  warn: "Needs a change",
  missing: "Missing",
  unknown: "Couldn't check",
};

function Row({ name, check }: { name: string; check: Check }) {
  const Icon =
    check.state === "ok" ? CircleCheck : check.state === "unknown" ? CircleHelp : CircleAlert;
  return (
    <li className="flex gap-3 text-sm">
      <Icon
        aria-hidden
        className={`mt-0.5 size-4 shrink-0 ${check.state === "ok" ? "" : check.state === "unknown" ? "text-mute" : "text-danger"}`}
      />
      <div className="min-w-0">
        <p>
          <span className="font-semibold">{name}</span>
          <span className="text-mute">{` · ${LABEL[check.state]}`}</span>
        </p>
        <p className="text-mute">{check.detail}</p>
        {check.fix && <p className="mt-0.5 break-words">{check.fix}</p>}
      </div>
    </li>
  );
}

/**
 * Settings, Messaging rules (E14-10): for each domain people send from through their own
 * mailbox, whether SPF, DKIM and DMARC are in place and what to fix.
 */
export function SendingDomainsSection({ domains }: { domains: DomainReport[] | "error" }) {
  return (
    <section
      aria-labelledby="sending-domains"
      className="bg-card rounded-card flex flex-col gap-4 p-4 md:p-[26px]"
    >
      <div className="flex flex-col gap-1">
        <h2 id="sending-domains" className="text-lg font-semibold">
          Sending domains
        </h2>
        <p className="text-mute text-sm">
          When people send email from their own mailbox, these three records on the domain decide
          whether it reaches the inbox. Your domain&apos;s administrator sets them where the
          domain&apos;s DNS is managed.
        </p>
      </div>
      {domains === "error" ? (
        <p className="text-mute text-sm">The sending domains didn&apos;t load. Reload the page.</p>
      ) : domains.length === 0 ? (
        <p className="text-mute text-sm">
          Nobody sends from their own mailbox yet. A person turns that on under Engagement, Mailbox
          sync. Until then email goes out through the shared sender.
        </p>
      ) : (
        <ul className="flex flex-col gap-4">
          {domains.map((d) => (
            <li key={d.domain} className="border-line rounded-2xl border p-4">
              <p className="text-sm font-semibold">
                {d.domain}
                <span className="text-mute font-normal">{` · ${PROVIDER_NAME[d.provider]}`}</span>
              </p>
              {d.managed ? (
                <p className="text-mute mt-1 text-sm">
                  A public mail domain: the provider runs these records, there is nothing to set.
                </p>
              ) : (
                <ul className="mt-3 flex flex-col gap-3">
                  <Row name="SPF" check={d.spf} />
                  <Row name="DKIM" check={d.dkim} />
                  <Row name="DMARC" check={d.dmarc} />
                </ul>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
