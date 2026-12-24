import { Core } from './core.js';
const core = new Core((m, tr) => self.postMessage(m, tr || []));
self.onmessage = e => core.handle(e.data);
self.postMessage({ t: 'alive' });
