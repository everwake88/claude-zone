// Saving on this device. Works without it too: every call may fail quietly.
const open = () => new Promise((ok, no) => { const r = indexedDB.open('everwake-atelier', 1); r.onupgradeneeded = () => r.result.createObjectStore('garments', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
let db; const store = async m => { db ??= await open(); return db.transaction('garments', m).objectStore('garments'); }, ask = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
export async function put(o) { await ask((await store('readwrite')).put(o)); }
export async function get(id) { try { return await ask((await store('readonly')).get(id)); } catch { return null; } }
export async function all() { try { return (await ask((await store('readonly')).getAll())).filter(o => o.id !== 'current').sort((a, b) => b.when - a.when); } catch { return []; } }
export async function del(id) { try { await ask((await store('readwrite')).delete(id)); } catch { /* nothing to remove */ } }
export const pref = { get(k) { try { return localStorage.getItem('atelier.' + k); } catch { return null; } }, set(k, v) { try { localStorage.setItem('atelier.' + k, v); } catch { /* private window */ } } };
// a real download, through the page's host when it is published inside Claude
const host = window.claude?.use ? window.claude.use('downloads').catch(() => null) : null; // asked for at once, so it is ready by the first save
export async function save(name, data, type = 'application/octet-stream') {
  const blob = data instanceof Blob ? data : new Blob([data], { type }); if (host) { const d = await Promise.race([host, new Promise(r => setTimeout(r, 8000, null))]); if (!d) throw new Error('noDownload'); await d.save({ filename: name, data: blob }); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
