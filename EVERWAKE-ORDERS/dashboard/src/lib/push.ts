import 'server-only';
import webpush, { WebPushError } from 'web-push';
import { adminClient } from './supabase/server';

// Sends the "ready" pushes that are due (019: push_queue). Called right after
// the team moves an order (/api/outbox/ping, the POS API) and by n8n's
// minute job (/api/push/run) for the reminder and anything moved elsewhere.
// VAPID keys: `npx web-push generate-vapid-keys`, then NEXT_PUBLIC_VAPID_PUBLIC_KEY
// and VAPID_PRIVATE_KEY in the environment.
interface Job { id: number; kind: string; title: string; body: string; url: string; icon: string | null; tag: string;
                subs: { endpoint: string; p256dh: string; auth: string }[] }

let ready: boolean | null = null;
function setup() {
  if (ready !== null) return ready;
  const pub = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return (ready = false);
  webpush.setVapidDetails(process.env.VAPID_SUBJECT || process.env.NEXT_PUBLIC_SITE_URL || 'https://everwake.tech', pub, priv);
  return (ready = true);
}
export const pushConfigured = () => !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY);

export async function sendDuePushes(limit = 50): Promise<{ ok: boolean; sent?: number; reason?: string }> {
  if (!setup()) return { ok: false, reason: 'VAPID keys are not set' };
  const db = adminClient();
  const { data, error } = await db.rpc('push_claim', { p_limit: limit });
  if (error) return { ok: false, reason: error.message };
  const jobs = (data || []) as Job[];
  let sent = 0;
  await Promise.all(jobs.map(async j => {
    const gone: string[] = [];
    let ok = j.subs.length === 0;          // nobody left to tell: done
    let err = '';
    const payload = JSON.stringify({ title: j.title, body: j.body, url: j.url, icon: j.icon, tag: j.tag });
    for (const s of j.subs) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload,
                                       { TTL: 900, urgency: 'high', timeout: 8000 });
        ok = true;
      } catch (e) {
        const code = e instanceof WebPushError ? e.statusCode : 0;
        if (code === 404 || code === 410) gone.push(s.endpoint);
        err = (e instanceof WebPushError ? `${e.statusCode} ${e.body || e.message}` : e instanceof Error ? e.message : String(e)).slice(0, 300);
      }
    }
    if (ok && j.subs.length) sent++;
    await db.rpc('push_done', { p_id: j.id, p_ok: ok, p_error: ok ? null : err || null, p_gone: gone });
  }));
  return { ok: true, sent };
}
