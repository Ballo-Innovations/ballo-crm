import { PageSettings } from "@/app/(app)/settings/page-settings";
import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { CAMPAIGN_KEYS, type CampaignKey } from "@/modules/campaigns/service";
import { can } from "@/lib/rbac";
import { getThreadInbox, listInbox } from "@/modules/inbox/queries";
import { canAssign } from "@/modules/inbox/service";
import { inboxStatusSchema, inboxViewSchema } from "@/modules/inbox/types";
import { getThread } from "@/modules/messages/queries";
import { messagesParamsSchema, type MessagesParams } from "@/modules/messages/types";

import { MessagesInbox } from "./messages-inbox";

export const metadata: Metadata = { title: "Messages" };

/**
 * Messages (E9-10): SMS, email and WhatsApp with customer contacts, one conversation per contact,
 * with the account beside it (design system, "Messages page"). Search, channel and unread filters
 * and the open conversation (`?c=<contactId>`) live in the URL. It is a shared inbox (E14-09,
 * E21-11): `?view=` narrows to Mine, Unassigned or Team and `?status=` to open, waiting or closed.
 */
export default async function MessagesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await getSessionUser();
  if (!user) redirect("/login?callbackUrl=%2Fmessages");
  if (!can(user, "records.view")) forbidden();

  const raw = await searchParams;
  const parsed = messagesParamsSchema.parse({
    q: typeof raw.q === "string" ? raw.q : undefined,
    channel: typeof raw.channel === "string" ? raw.channel : undefined,
    unread: typeof raw.unread === "string" ? raw.unread : undefined,
    c: typeof raw.c === "string" ? raw.c : undefined,
  });
  const params: MessagesParams = {
    q: parsed.q,
    channel: parsed.channel,
    unread: parsed.unread,
    contactId: parsed.c,
    view: inboxViewSchema.parse(typeof raw.view === "string" ? raw.view : undefined),
    status: inboxStatusSchema.parse(typeof raw.status === "string" ? raw.status : undefined),
  };
  // ?campaign=<key> (from Leads, Forecast, Contracts, Accounts, the dashboard or Brutus) opens
  // New message on that campaign.
  const campaign = (CAMPAIGN_KEYS as readonly string[]).includes(String(raw.campaign))
    ? (raw.campaign as CampaignKey)
    : null;
  const [list, thread, inbox] = await Promise.all([
    listInbox(user, { ...params, view: params.view ?? "all", status: params.status ?? "any" }),
    params.contactId ? getThread(user, params.contactId) : null,
    params.contactId ? getThreadInbox(user, params.contactId) : null,
  ]);

  return (
    <MessagesInbox
      params={params}
      list={list}
      thread={thread}
      inbox={inbox}
      userId={user.id}
      canSeeTimes={canAssign(user.role)}
      canSend={can(user, "engagement.log")}
      initialCampaign={can(user, "engagement.log") ? campaign : null}
      openCompose={can(user, "engagement.log") && (raw.compose === "1" || campaign !== null)}
      canAddContact={can(user, "engagement.log") && can(user, "records.edit")}
      settings={<PageSettings user={user} page="/messages" raw={raw} />}
    />
  );
}
