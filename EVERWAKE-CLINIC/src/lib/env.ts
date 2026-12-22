// NEXT_PUBLIC_ names are written out in full because Next replaces them at build time.
const publicEnv = {
  NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
};

export const supabaseUrl = publicEnv.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const supabaseAnonKey = publicEnv.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

/** Names of the required settings that are still empty. Never the values. */
export function missingEnv(): string[] {
  return Object.entries({ ...publicEnv, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY })
    .filter(([, value]) => !value)
    .map(([name]) => name);
}
