import type { Metadata } from "next";

import { OfflineApp } from "@/components/offline/offline-app";

export const metadata: Metadata = { title: "Offline copy" };

// The same page for everyone, with no data in it: the service worker keeps it so the installed
// app opens with no signal (E21-19). What it shows comes from the copy kept on the device.
export const dynamic = "force-static";

export default function OfflinePage() {
  return <OfflineApp />;
}
