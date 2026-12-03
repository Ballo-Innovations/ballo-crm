import type { Metadata } from "next";
import { forbidden, redirect } from "next/navigation";

import { getSessionUser } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { getThread, listConversations } from "@/modules/messages/queries";
import { messagesParamsSchema, type MessagesParams } from "@/modules/messages/types";

import { MessagesInbox } from "./messages-inbox";

export const metadata: Metadata = { title: "Messages" };

/**
 * Messages (E9-10): SMS, email and WhatsApp with customer contacts, one conversation per contact,
 * with the account beside it (design system, "Messages page"). Search, channel and unread filters
 * and the open conversation (`?c=<contactId>`) live in the URL.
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
  };
  const [list, thread] = await Promise.all([
    listConversations(user, params),
    params.contactId ? getThread(user, params.contactId) : null,
  ]);

  return (
    <MessagesInbox
      params={params}
      list={list}
      thread={thread}
      canSend={can(user, "engagement.log")}
      canAddContact={can(user, "engagement.log") && can(user, "records.edit")}
    />
  );
}
