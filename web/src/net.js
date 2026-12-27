// Talks to the local office server. The token comes from the address once and is then kept in the browser
import { tr } from './i18n.js';
import { store } from './dom.js';

const hash = new URLSearchParams(location.hash.slice(1));
export const asked = { project: hash.get('p') || '', embed: hash.get('embed') === '1', text: hash.get('say') || '' };
let token = hash.get('t') || store('token') || '';
if (hash.get('t')) store('token', token);
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

export class ApiError extends Error {
  constructor(text, status) {
    super(text);
    this.status = status;
  }
}
async function call(path, opt = {}) {
  let r;
  try {
    r = await fetch('/api/' + path, { cache: 'no-store', ...opt, headers: { 'X-Holon-Token': token, ...opt.headers } });
  } catch {
    throw new ApiError(tr('The office is not answering. It may have been closed: run "holon office" in a terminal to open it again.'), 0);
  }
  if (!r.ok) {
    let why = '';
    try {
      why = (await r.json()).error;
    } catch {
      /* Not JSON */
    }
    throw new ApiError(why || tr('Something went wrong ({0}).', r.status), r.status);
  }
  return r;
}
export const get = async (path, q) => (await call(path + (q ? '?' + new URLSearchParams(q) : ''))).json();
export const post = async (path, body) =>
  (await call(path, { method: 'POST', body: JSON.stringify(body || {}), headers: { 'Content-Type': 'application/json' } })).json();
export const upload = async (blob) => (await (await call('upload', { method: 'POST', body: blob })).json()).path;
const pics = new Map();
export async function picture(path, q) {
  const k = path + JSON.stringify(q);
  if (!pics.has(k)) {
    const u = URL.createObjectURL(await (await call(path + '?' + new URLSearchParams(q))).blob());
    pics.set(k, u);
    if (pics.size > 60) {
      const [a, b] = pics.entries().next().value;
      URL.revokeObjectURL(b);
      pics.delete(a);
    }
  }
  return pics.get(k);
}

// Event stream. Reconnects by itself, waiting longer each time, up to 8 seconds
export function listen(on) {
  let wait = 400;
  (async function go() {
    let seen = Date.now();
    const cut = new AbortController();
    const guard = setInterval(() => Date.now() - seen > 40000 && cut.abort(), 5000);
    try {
      const r = await call('stream', { signal: cut.signal });
      wait = 400;
      const rd = r.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await rd.read();
        if (done) break;
        seen = Date.now();
        buf += dec.decode(value, { stream: true });
        for (let i; (i = buf.indexOf('\n\n')) >= 0; buf = buf.slice(i + 2)) {
          const x = buf.slice(0, i);
          const m = /^event: (\w+)\ndata: (.*)$/s.exec(x);
          if (m) on(m[1], JSON.parse(m[2]));
        }
      }
      on('off');
    } catch (e) {
      if (e.status === 401 || e.status === 403) return on('locked', e.message);
      on('off');
    } finally {
      clearInterval(guard);
    }
    setTimeout(go, wait);
    wait = Math.min(8000, wait * 1.7);
  })();
}
