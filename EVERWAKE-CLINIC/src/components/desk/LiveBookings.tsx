"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { browserClient } from "@/lib/supabase/browser";

/** Refreshes the page the moment a booking is made or changes, for rows this person may see. */
export function LiveBookings({ clinicId }: { clinicId: string }) {
  const router = useRouter();
  useEffect(() => {
    const db = browserClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const channel = db
      .channel(`bookings-${clinicId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "appointments", filter: `clinic_id=eq.${clinicId}` }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => router.refresh(), 250);
      });
    // The token goes first. Subscribing before it is loaded joins as a stranger, and the
    // database then refuses the subscription without any error on the page.
    void db.auth.getSession().then(async ({ data }) => {
      if (!data.session || stopped) return;
      await db.realtime.setAuth(data.session.access_token);
      if (!stopped) channel.subscribe();
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
      void db.removeChannel(channel);
    };
  }, [clinicId, router]);
  return null;
}
