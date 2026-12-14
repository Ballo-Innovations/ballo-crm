// leadalerts module - forms and views (E13-48).

import { z } from "zod";

export const preferencesSchema = z.object({
  leadAlertEmail: z.boolean({ error: "Choose on or off." }),
  leadDigest: z.boolean({ error: "Choose on or off." }),
});

export type AlertPreferences = {
  leadAlertEmail: boolean;
  leadDigest: boolean;
  /** Managers and admins get the digest; nobody else is offered it. */
  digestOffered: boolean;
  /** Where the emails go. */
  email: string | null;
};
