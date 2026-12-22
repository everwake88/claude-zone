import { NextResponse, type NextRequest } from "next/server";
import { staffClient } from "@/lib/supabase/server";

/** Where the "forgot password" email lands. */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const { error } = code ? await (await staffClient()).auth.exchangeCodeForSession(code) : { error: true };
  const url = request.nextUrl.clone();
  url.pathname = error ? "/desk/login" : "/desk/set-password";
  url.search = error ? "?link=expired" : "";
  return NextResponse.redirect(url);
}
