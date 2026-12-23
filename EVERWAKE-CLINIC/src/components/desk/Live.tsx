"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { browserClient } from "@/lib/supabase/browser";

type Table = "appointments" | "conversations" | "lab_orders" | "lab_order_items";

/** Refreshes the page the moment one of these changes, for rows this person may see. */
export function Live({ clinicId, tables }: { clinicId: string; tables: Table[] }) {
  const router = useRouter();
  const names = tables.join();
  useEffect(() => {
    const db = browserClient();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const channel = db.channel(`${names}-${clinicId}`);
    for (const table of names.split(",")) {
      channel.on("postgres_changes", { event: "*", schema: "public", table, filter: `clinic_id=eq.${clinicId}` }, () => {
        clearTimeout(timer);
        timer = setTimeout(() => router.refresh(), 250);
      });
    }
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
  }, [clinicId, names, router]);
  return null;
}
