import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { missingEnv, supabaseAnonKey, supabaseUrl } from "@/lib/env";

/** Keeps a staff session fresh. Patients' pages have no session and never come through here. */
export async function proxy(request: NextRequest) {
  if (missingEnv().length) return NextResponse.next();
  let response = NextResponse.next({ request });
  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (all) => {
        for (const { name, value } of all) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of all) response.cookies.set(name, value, options);
      },
    },
  });
  await supabase.auth.getUser();
  return response;
}

export const config = { matcher: ["/desk/:path*", "/mic/:path*", "/api/stt/:path*", "/api/visits/:path*", "/c/:clinic/book"] };
