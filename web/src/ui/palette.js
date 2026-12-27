// ⌘K: type a few letters to go anywhere, find anyone, do anything
import { tr } from '../i18n.js';
import { $, btn, clip, h, fill } from '../dom.js';
import { icon } from '../icons.js';
import { doing, P, S } from '../state.js';
import { act } from './core.js';

export const shown = () => !!$('#cover .pal');
export function close() {
  if (!shown()) return false;
  $('#cover').replaceChildren();
  return true;
}
function rows() {
  const L = [];
  const p = P();
  const W = S.world;
  for (const q of [...(p ? [p] : []), ...W.projects.filter((x) => x !== p)]) {
    for (const a of q.agents)
      L.push({ i: 'user', t: a.name, d: q.name + ' · ' + clip(doing(a), 22), k: a.title + a.family, f: () => act.goto(q.id, 'agent:' + a.id) });
  }
  for (const q of W.projects) L.push({ i: 'folder', t: q.name, d: tr('Go into this room'), k: q.path, f: () => act.go(q.id) });
  if (p)
    for (const [i, t, k] of [
      ['board', tr('Board'), 'board'],
      ['box', tr('Results shelf'), 'rack'],
      ['drawer', tr('Earlier conversations'), 'cabinet'],
      ['hand', tr('Rules'), 'rules'],
      ['plus', tr('Bring in someone new'), 'seat:0'],
    ])
      L.push({ i, t, d: p.name, k: '', f: () => act.open(k) });
  for (const q of W.projects) for (const c of q.cards) L.push({ i: 'board', t: c.t, d: q.name, k: c.id, f: () => act.goto(q.id, 'board', c.id) });
  L.push(
    { i: 'bell', t: tr('Waiting for me'), d: '', k: 'inbox', f: () => act.open('tray') },
    { i: 'cup', t: tr('Hours left'), d: '', k: tr('quota usage limit'), f: () => act.open('coffee') },
    { i: 'rewind', t: tr('What did I miss?'), d: tr('Rewind 24 hours'), k: 'rewind', f: () => act.reel() },
    { i: 'play', t: tr('Show me around'), d: '', k: 'tour', f: () => act.tour() },
  );
  for (const [i, t, k] of [
    ['folder', tr('Settings: projects'), 'projects'],
    ['team', tr('Settings: agents'), 'agents'],
    ['code', tr('Settings: editor'), 'editor'],
    ['user', tr('Settings: your look'), 'me'],
    ['sun', tr('Settings: experience'), 'feel'],
    ['wrench', tr('Settings: diagnostics'), 'check'],
  ])
    L.push({ i, t, d: '', k: tr('settings update install sign in model sound notifications language'), f: () => act.settings(k) });
  return L;
}
export function open() {
  const all = rows();
  let at = 0;
  let L = [];
  const ul = h('ul', { role: 'listbox' });
  const q = h('input', { placeholder: tr('Where to? Who to?'), 'aria-label': tr('Find') });
  const go = (x) => {
    close();
    x?.f();
  };
  const draw = () => {
    const k = q.value.trim().toLowerCase();
    L = all.filter((x) => !k || (x.t + ' ' + x.d + ' ' + x.k).toLowerCase().includes(k)).slice(0, k ? 12 : 9);
    at = Math.max(0, Math.min(at, L.length - 1));
    fill(
      ul,
      ...L.map((x, i) =>
        h(
          'li',
          { class: i === at ? 'at' : '', role: 'option', 'aria-selected': String(i === at) },
          btn('', [icon(x.i), h('b', null, x.t), h('span', null, x.d)], () => go(x), { tabindex: -1 }),
        ),
      ),
    );
    if (!L.length) ul.append(h('li', null, h('span.dim', { style: { padding: '9px 14px', display: 'block' } }, tr('Nothing found.'))));
    ul.children[at]?.scrollIntoView({ block: 'nearest' });
  };
  q.oninput = () => ((at = 0), draw());
  q.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') at++;
    else if (e.key === 'ArrowUp') at--;
    else if (e.key === 'Enter') return (e.preventDefault(), go(L[at]));
    else return;
    e.preventDefault();
    draw();
  };
  $('#cover').className = '';
  fill($('#cover'), h('div.pal', { role: 'dialog', 'aria-label': tr('Find') }, q, ul));
  draw();
  q.focus();
}
