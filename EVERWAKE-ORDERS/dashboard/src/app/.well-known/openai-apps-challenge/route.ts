export const dynamic = 'force-dynamic';

// OpenAI checks that the domain is ours before it lists the app: the token
// from its submission page, and nothing else
export function GET() {
  const token = process.env.OPENAI_APPS_CHALLENGE;
  return token ? new Response(token, { headers: { 'content-type': 'text/plain; charset=utf-8' } }) : new Response('', { status: 404 });
}
