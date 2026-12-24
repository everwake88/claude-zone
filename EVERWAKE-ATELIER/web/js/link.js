// Talks to the core, in a worker when the browser allows it.
export function connect(on) {
  return new Promise(resolve => {
    let done = false; const pend = new Map(); let n = 0;
    const recv = m => { if (m.id != null && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); m.t === 'error' ? p.no(new Error(m.message)) : p.ok(m); if (m.t !== 'body') return; } on(m); };
    const api = send => ({ send, ask: (m, tr) => new Promise((ok, no) => { const id = ++n; pend.set(id, { ok, no }); send({ ...m, id }, tr); }) });
    const local = async () => { if (done) return; done = true; const { Core } = await import('./core.js'), core = new Core(m => queueMicrotask(() => recv(m))); resolve({ ...api(m => { core.handle(structuredClone(m)); }), worker: false }); };
    try {
      const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }), t = setTimeout(() => { w.terminate(); local(); }, 6000);
      w.onmessage = e => { if (e.data.t === 'alive') { if (done) return; done = true; clearTimeout(t); resolve({ ...api((m, tr) => w.postMessage(m, tr || [])), worker: true }); } else recv(e.data); };
      w.onerror = () => { clearTimeout(t); if (!done) local(); };
    } catch { local(); }
  });
}
