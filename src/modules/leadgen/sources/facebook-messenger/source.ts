// leadgen source `facebook-messenger` (E13-11): Facebook Page messages to intake items. Pure:
// the receiver (E13-05) verifies the call and hands this parse only the part for the Page an
// organisation connected. The sender's Page-scoped id is how the lead is reached and how later
// messages join it; the message id is the channelRef, so a retry is a duplicate. `resolve`
// names the sender from their profile when they share it.

import { MESSENGER_PROFILE, withProfileNames } from "../meta-profile";
import { parseMessaging, type MessagingSource } from "../meta-messaging";
import type { SourceResolver, SyncSourceParser } from "../types";

const SOURCE: MessagingSource = {
  key: "facebook-messenger",
  channel: "FACEBOOK",
  identity: "MESSENGER",
  object: "page",
};

export const parse: SyncSourceParser = (payload) => parseMessaging(payload, SOURCE);

export const resolve: SourceResolver = (items, ctx) =>
  withProfileNames(items, ctx, MESSENGER_PROFILE);
