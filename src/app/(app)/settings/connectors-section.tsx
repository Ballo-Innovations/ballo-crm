"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, CircleCheck, Unplug } from "lucide-react";

import { notify } from "@/components/feedback/notify";
import { AppButton } from "@/components/shared/app-button";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import { KitCheckbox } from "@/components/shared/kit-checkbox";
import { useFormat } from "@/components/shared/organisation-locale";
import { GhostRows } from "@/components/shared/page-states";
import { Switch } from "@/components/ui/switch";
import {
  removeConnectorAction,
  saveAccountingConnectorAction,
  saveChatConnectorAction,
  testConnectorAction,
} from "@/modules/connectors/actions";
import {
  CHANNEL_MAX,
  CHAT_EVENTS,
  type ChatEventKey,
  type ConnectorKind,
  type ConnectorRow,
  type ConnectorsView,
} from "@/modules/connectors/types";

const FIELD =
  "border-line bg-card w-full rounded-xl border px-3 py-2 text-sm outline-none focus:border-ink";
const CARD = "bg-card rounded-card flex min-w-0 flex-col gap-4 p-4 md:p-[26px]";

export function ConnectorsLoading() {
  return (
    <section aria-busy className={CARD}>
      <GhostRows count={3} />
    </section>
  );
}

/** The last call's outcome, in words and with an icon, never colour alone. */
function Outcome({ row }: { row: ConnectorRow }) {
  const fmt = useFormat();
  if (row.lastError) {
    return (
      <p role="status" className="text-danger flex items-start gap-2 text-sm">
        <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0 break-words">The last call failed: {row.lastError}</span>
      </p>
    );
  }
  if (!row.lastTestedAt) return null;
  return (
    <p role="status" className="text-mute flex items-center gap-2 text-sm">
      <CircleCheck aria-hidden className="size-4 shrink-0" />
      Test passed on {fmt.dateTime(row.lastTestedAt)}
    </p>
  );
}

function useConnector(kind: ConnectorKind, name: string) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [testing, setTesting] = useState(false);
  const [dropping, setDropping] = useState(false);

  async function test() {
    setTesting(true);
    const res = await testConnectorAction(kind);
    setTesting(false);
    if (!res.ok) notify.error(res.error.message);
    else if (res.data.ok) notify.success(`${name} test sent`);
    else notify.error(`${name} test failed: ${res.data.error}`);
    router.refresh();
  }

  function remove() {
    start(async () => {
      const res = await removeConnectorAction(kind);
      if (res.ok) notify.success(`${name} disconnected`);
      else notify.error(res.error.message);
      setDropping(false);
      router.refresh();
    });
  }

  return { router, busy, start, testing, test, dropping, setDropping, remove };
}

function ChatCard({ row, live }: { row: ConnectorRow | null; live: boolean }) {
  const c = useConnector("CHAT", "Team chat");
  const [channel, setChannel] = useState(row?.channel ?? "");
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<ChatEventKey[]>(
    row
      ? (row.events.filter((e) => CHAT_EVENTS.some((x) => x.key === e)) as ChatEventKey[])
      : ["deal.won", "lead.gold"],
  );
  const [active, setActive] = useState(row?.active ?? true);
  const [problem, setProblem] = useState<string | null>(null);

  function toggle(key: ChatEventKey) {
    setEvents((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]));
  }

  function save() {
    setProblem(null);
    c.start(async () => {
      const res = await saveChatConnectorAction({ channel, webhookUrl: url, events, active });
      if (res.ok) {
        notify.success("Team chat saved");
        setUrl("");
        c.router.refresh();
      } else {
        setProblem(res.error.message);
      }
    });
  }

  return (
    <section aria-labelledby="chat-connector" className={CARD}>
      <div className="flex flex-col gap-1">
        <h2 id="chat-connector" className="text-[17px] font-bold">
          Team chat alerts
        </h2>
        <p className="text-mute text-sm">
          Post the moments your team cares about to one chat channel, each with a link back to the
          record. In your chat tool, add an incoming webhook to the channel and paste its address
          here.
        </p>
        {!live && (
          <p className="text-mute text-sm">
            This server is in test mode: alerts go to the test service and show in the log below,
            not in a real channel.
          </p>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-mute text-xs">Channel name</span>
          <input
            value={channel}
            onChange={(e) => setChannel(e.target.value)}
            maxLength={CHANNEL_MAX}
            placeholder="#sales"
            className={FIELD}
          />
        </label>
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-mute text-xs">
            Incoming webhook address
            {row?.secretLast4 ? ` (saved, ends in ${row.secretLast4})` : ""}
          </span>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            type="url"
            autoComplete="off"
            placeholder={row?.secretLast4 ? "Leave blank to keep the saved one" : "https://"}
            className={FIELD}
          />
        </label>
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="text-mute mb-2 text-xs">Post when</legend>
        {CHAT_EVENTS.map((e) => (
          <div key={e.key} className="flex items-center gap-3 text-sm">
            <KitCheckbox
              id={`chat-${e.key}`}
              checked={events.includes(e.key)}
              onChange={() => toggle(e.key)}
            />
            <label htmlFor={`chat-${e.key}`}>{e.label}</label>
          </div>
        ))}
      </fieldset>

      <label className="flex items-center gap-3 text-sm">
        <Switch checked={active} onCheckedChange={setActive} aria-label="Post alerts to chat" />
        <span>{active ? "Alerts are on" : "Alerts are paused"}</span>
      </label>

      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
      {row && <Outcome row={row} />}

      <div className="flex flex-wrap gap-2">
        <AppButton variant="primary" size="sm" loading={c.busy} onClick={save}>
          Save
        </AppButton>
        {row && (
          <>
            <AppButton
              variant="tertiary"
              size="sm"
              loading={c.testing}
              disabled={c.busy}
              onClick={() => void c.test()}
            >
              Send a test message
            </AppButton>
            <AppButton
              variant="ghost"
              size="sm"
              icon={Unplug}
              disabled={c.busy || c.testing}
              onClick={() => c.setDropping(true)}
            >
              Disconnect
            </AppButton>
          </>
        )}
      </div>

      <ConfirmDialog
        open={c.dropping}
        onOpenChange={(o) => !o && c.setDropping(false)}
        destructive
        icon={Unplug}
        title="Disconnect team chat?"
        description="Alerts stop posting and the saved webhook address is deleted. You can connect it again at any time."
        actionLabel="Disconnect"
        busyLabel="Disconnecting"
        busy={c.busy}
        onConfirm={c.remove}
      />
    </section>
  );
}

function AccountingCard({ row, pushed }: { row: ConnectorRow | null; pushed: number }) {
  const c = useConnector("ACCOUNTING", "Accounting");
  const [apiKey, setApiKey] = useState("");
  const [active, setActive] = useState(row?.active ?? true);
  const [problem, setProblem] = useState<string | null>(null);

  function save() {
    setProblem(null);
    c.start(async () => {
      const res = await saveAccountingConnectorAction({ apiKey, active });
      if (res.ok) {
        notify.success("Accounting saved");
        setApiKey("");
        c.router.refresh();
      } else {
        setProblem(res.error.message);
      }
    });
  }

  return (
    <section aria-labelledby="accounting-connector" className={CARD}>
      <div className="flex flex-col gap-1">
        <h2 id="accounting-connector" className="text-[17px] font-bold">
          Accounting
        </h2>
        <p className="text-mute text-sm">
          When a contract is signed or a quote is accepted, the customer and an invoice draft go to
          your accounting system, once, and the invoice&apos;s reference is kept on the record. A
          deal with both a quote and a contract gets one draft, not two.
        </p>
        <p className="text-mute text-sm">
          No accounting provider is connected on this server yet: drafts go to the test service and
          show in the log below.
        </p>
      </div>

      <label className="flex flex-col gap-1 text-sm sm:max-w-md">
        <span className="text-mute text-xs">
          API key{row?.secretLast4 ? ` (saved, ends in ${row.secretLast4})` : " (optional for now)"}
        </span>
        <input
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          type="password"
          autoComplete="off"
          placeholder={row?.secretLast4 ? "Leave blank to keep the saved one" : ""}
          className={FIELD}
        />
      </label>

      <label className="flex items-center gap-3 text-sm">
        <Switch checked={active} onCheckedChange={setActive} aria-label="Push to accounting" />
        <span>{active ? "Invoice drafts are on" : "Invoice drafts are paused"}</span>
      </label>

      {row && (
        <p className="text-mute text-sm">
          {pushed === 0
            ? "Nothing has been sent to accounting yet."
            : pushed === 1
              ? "1 record carries an accounting reference."
              : `${pushed} records carry an accounting reference.`}
        </p>
      )}
      {problem && (
        <p role="alert" className="text-danger text-sm">
          {problem}
        </p>
      )}
      {row && <Outcome row={row} />}

      <div className="flex flex-wrap gap-2">
        <AppButton variant="primary" size="sm" loading={c.busy} onClick={save}>
          {row ? "Save" : "Turn on"}
        </AppButton>
        {row && (
          <>
            <AppButton
              variant="tertiary"
              size="sm"
              loading={c.testing}
              disabled={c.busy}
              onClick={() => void c.test()}
            >
              Send a test customer
            </AppButton>
            <AppButton
              variant="ghost"
              size="sm"
              icon={Unplug}
              disabled={c.busy || c.testing}
              onClick={() => c.setDropping(true)}
            >
              Disconnect
            </AppButton>
          </>
        )}
      </div>

      <ConfirmDialog
        open={c.dropping}
        onOpenChange={(o) => !o && c.setDropping(false)}
        destructive
        icon={Unplug}
        title="Disconnect accounting?"
        description="Invoice drafts stop and the saved key is deleted. References already on contracts and quotes stay."
        actionLabel="Disconnect"
        busyLabel="Disconnecting"
        busy={c.busy}
        onConfirm={c.remove}
      />
    </section>
  );
}

/** Settings, Integrations (E18-06): team chat alerts and the accounting connector. */
export function ConnectorsSection({ view }: { view: ConnectorsView | "error" }) {
  if (view === "error") {
    return (
      <section className={CARD}>
        <p className="text-mute text-sm">
          Team chat and accounting didn&apos;t load. Reload the page.
        </p>
      </section>
    );
  }
  if (!view.allowed) return null;
  // The key makes a card start afresh after a save, a test or a disconnect.
  const stamp = (r: ConnectorRow | null) =>
    r ? `${r.secretLast4}-${r.lastTestedAt?.toString()}-${r.lastError}-${r.active}` : "none";
  return (
    <>
      <ChatCard key={`chat-${stamp(view.chat)}`} row={view.chat} live={view.chatLive} />
      <AccountingCard
        key={`acc-${stamp(view.accounting)}`}
        row={view.accounting}
        pushed={view.accountingPushed}
      />
    </>
  );
}
