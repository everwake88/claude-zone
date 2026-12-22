import { createBrowserClient } from "@supabase/ssr";
import { supabaseAnonKey, supabaseUrl } from "@/lib/env";

export function browserClient() {
  return createBrowserClient(supabaseUrl, supabaseAnonKey);
}
