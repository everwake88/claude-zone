import 'server-only';
import { platform } from './engine';
import { same } from './crypto';
/** calls that only our own n8n may make: they carry the secret both sides read from the database */
export async function fromEngine(req: Request): Promise<boolean> { const p = await platform(); return !!p?.engine_secret && same(req.headers.get('x-engine-secret') ?? '', p.engine_secret); }
