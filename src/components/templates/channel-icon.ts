import { Mail, MessageCircle, MessageSquare, type LucideIcon } from "lucide-react";

import type { TemplateRow } from "@/modules/templates/types";

/** The channel's icon, as Messages shows it. */
export const CHANNEL_ICON: Record<TemplateRow["channel"], LucideIcon> = {
  SMS: MessageSquare,
  EMAIL: Mail,
  WHATSAPP: MessageCircle,
};

/** What each channel's group says under its name. */
export const CHANNEL_HINT: Record<TemplateRow["channel"], string> = {
  SMS: "160 characters fit in one SMS part",
  EMAIL: "Sent from your own address",
  WHATSAPP: "Only a template Meta approved can start a conversation",
};
