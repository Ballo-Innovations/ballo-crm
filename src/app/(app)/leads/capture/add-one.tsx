"use client";

import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";

import { AppButton } from "@/components/shared/app-button";

/** Opens the one-lead panel (type, paste, photo or voice) from Lead capture. */
export function AddOneLead() {
  const router = useRouter();
  return (
    <AppButton variant="hero" icon={Plus} onClick={() => router.push("/leads?open=new")}>
      Add one lead
    </AppButton>
  );
}
