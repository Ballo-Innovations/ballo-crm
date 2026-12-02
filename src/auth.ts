import "server-only";

import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";

import { authConfig } from "@/auth.config";
import {
  authorizeCredentials,
  withMembershipClaims,
  withUserClaims,
  type MembershipClaim,
  type Role,
} from "@/lib/auth-session";
import { db } from "@/lib/db";
import { verifyPassword } from "@/lib/password";

/** A user's memberships as claims: which organisations they can open, and as what. */
async function membershipsOf(userId: string): Promise<MembershipClaim[]> {
  const rows = await db.membership.findMany({
    where: { userId },
    orderBy: { createdAt: "asc" },
    select: {
      organisationId: true,
      role: true,
      teamId: true,
      active: true,
      organisation: { select: { status: true } },
    },
  });
  return rows.map(({ organisation, ...m }) => ({
    ...m,
    suspended: organisation.status === "SUSPENDED",
  }));
}

/**
 * Auth.js with email + password (E0-04). Route handler: src/app/api/auth/[...nextauth]/route.ts.
 * The session names one organisation (ADR-005); `switchOrganisation` moves it to another.
 */
export const {
  handlers,
  auth,
  signIn,
  signOut,
  unstable_update: updateSession,
} = NextAuth({
  ...authConfig,
  callbacks: {
    ...authConfig.callbacks,
    async jwt({ token, user, trigger, session }) {
      // A session update asks to open another organisation. The request can come from the
      // browser, so the membership is read from the database here, never taken from the caller.
      const wanted = (session as { organisationId?: unknown } | undefined)?.organisationId;
      if (trigger === "update" && typeof wanted === "string" && typeof token.uid === "string") {
        const membership = (await membershipsOf(token.uid)).find(
          (m) => m.organisationId === wanted && m.active !== false && !m.suspended,
        );
        if (!membership) return token;
        await db.user.update({ where: { id: token.uid }, data: { lastOrganisationId: wanted } });
        return withMembershipClaims(token, membership);
      }
      return withUserClaims(
        token,
        user as
          { id?: string; organisationId?: string; role?: Role; teamId?: string | null } | undefined,
      );
    },
  },
  providers: [
    Credentials({
      credentials: { email: {}, password: {} },
      authorize: (input) =>
        authorizeCredentials(input, {
          findUserByEmail: async (email) => {
            const found = await db.user.findUnique({
              where: { email },
              select: {
                id: true,
                email: true,
                name: true,
                password: true,
                lastOrganisationId: true,
              },
            });
            return found ? { ...found, memberships: await membershipsOf(found.id) } : null;
          },
          verifyPassword,
        }),
    }),
  ],
});
