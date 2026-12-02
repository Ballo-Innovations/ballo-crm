import { z } from "zod";

/** "Forgot password?": the work email the link goes to. */
export const forgotPasswordSchema = z.object({
  email: z
    .string({ error: "Enter your work email." })
    .trim()
    .toLowerCase()
    .pipe(z.email({ error: "Enter a valid email, like name@company.zm." })),
});

/** The same password rules as sign-up and the admin's "First password" (at least 10, at most 200). */
export const resetPasswordSchema = z
  .object({
    token: z.string().min(1).max(200),
    password: z
      .string({ error: "Use at least 10 characters." })
      .min(10, "Use at least 10 characters.")
      .max(200, "Keep it under 200 characters."),
    confirm: z.string({ error: "Type the new password again." }),
  })
  .refine((v) => v.password === v.confirm, {
    path: ["confirm"],
    error: "The two passwords don't match.",
  });

export type ResetRequestResult =
  { status: "sent" } | { status: "rate_limited"; retryAfterSeconds: number };
