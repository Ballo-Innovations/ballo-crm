"use client";

import { createContext, useContext } from "react";

import type { Role } from "@/lib/auth-session";

const RoleContext = createContext<Role>("READONLY");

/** The signed-in user's role, for client components that hide what the role cannot open. */
export function RoleProvider({ role, children }: { role: Role; children: React.ReactNode }) {
  return <RoleContext.Provider value={role}>{children}</RoleContext.Provider>;
}

export function useRole(): Role {
  return useContext(RoleContext);
}
