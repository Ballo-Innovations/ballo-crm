import { z } from "zod";

/** What Settings, WhatsApp shows. Never carries a token. */
export type WhatsAppView = {
  /** Embedded Signup can run here (the Meta app is set up, or mock mode). */
  available: boolean;
  /** For the Meta popup. Null when signup is not available. */
  signup: {
    appId: string;
    configId: string;
    graphVersion: string;
    sessionInfoVersion: string;
    mock: boolean;
  } | null;
  /** The organisation's own number, or null: messages go from Ballo's shared number. */
  number: {
    id: string;
    displayPhoneNumber: string | null;
    verifiedName: string | null;
    businessAccountId: string;
    phoneNumberId: string;
    connectedAt: Date;
    tokenExpiresAt: Date | null;
    health: "CONNECTED" | "EXPIRING" | "EXPIRED";
  } | null;
  /** Business accounts connected for lead capture only, which have no number to send from. */
  leadCaptureOnly: number;
};

/** What the Meta popup hands back: the OAuth code and the account and number picked there. */
export const completeSignupSchema = z.object({
  code: z.string().trim().min(1, "Meta didn't return a sign-in code. Try again."),
  wabaId: z.string().trim().regex(/^\d+$/, "Pick a WhatsApp Business account in Meta."),
  phoneNumberId: z.string().trim().regex(/^\d+$/, "Pick a phone number in Meta."),
  businessId: z.string().trim().optional(),
});
export type CompleteSignupInput = z.infer<typeof completeSignupSchema>;

export type CompleteSignupResult = { phoneRegistered: boolean; displayPhoneNumber: string | null };
