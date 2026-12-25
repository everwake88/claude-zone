import 'server-only';
import { asSystem } from './db';

// Two small knocks on n8n's door. Neither is needed for correctness (its clock picks everything up within a minute),
// they only make a reply leave now instead of then.
export const platform = () => asSystem((d) => d.one<{ dashboard_url: string; n8n_url: string; engine_secret: string }>('select dashboard_url, n8n_url, engine_secret from travel.platform'));
async function knock(path: string, body: unknown, header = false): Promise<boolean> {
  try {
    const p = await platform(); if (!p?.n8n_url) return false;
    const r = await fetch(`${p.n8n_url.replace(/\/$/, '')}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(header ? { 'x-engine-secret': p.engine_secret } : {}) }, body: JSON.stringify(body), signal: AbortSignal.timeout(4000) });
    return r.ok;
  } catch { return false; }
}
export const pingOutbox = () => knock('/webhook/everwake-travel-outbox', {}, true);
export const wakeAgent = (token: string, conversation: string) => knock(`/webhook/everwake-travel?token=${encodeURIComponent(token)}`, { provider: 'wake', conversation_id: conversation });
export const toAgent = (token: string, body: unknown) => knock(`/webhook/everwake-travel?token=${encodeURIComponent(token)}`, body);
