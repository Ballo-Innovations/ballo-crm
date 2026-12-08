// leadgen source `instagram-dm` (E13-11): Instagram messages, story replies and message
// requests to intake items. Pure, like facebook-messenger (the same Messenger platform format):
// the sender's Instagram-scoped id reaches the person and joins later messages to the lead, the
// message id is the channelRef. `resolve` names the sender from their profile when shared.

import { INSTAGRAM_PROFILE, withProfileNames } from "../meta-profile";
import { parseMessaging, type MessagingSource } from "../meta-messaging";
import type { SourceResolver, SyncSourceParser } from "../types";

const SOURCE: MessagingSource = {
  key: "instagram-dm",
  channel: "INSTAGRAM",
  identity: "INSTAGRAM",
  object: "instagram",
};

export const parse: SyncSourceParser = (payload) => parseMessaging(payload, SOURCE);

export const resolve: SourceResolver = (items, ctx) =>
  withProfileNames(items, ctx, INSTAGRAM_PROFILE);
