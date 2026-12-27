// The message bar, on the desk and in every room. See who you are talking to, then say it; the conversation grows out of the same spot
import { tr } from '../i18n.js';
import { $, btn, clip, fill, h, ibtn } from '../dom.js';
import { icon } from '../icons.js';
import { A, busyAway, colorOf, doing, labelOf, P, S, usable } from '../state.js';
import { act, menu, toast, wide } from './core.js';
import { invite } from './dialogue.js';

const bar = $('#bar');
const ta = h('textarea', { rows: 1, 'aria-label': tr('Message') });
const who = btn('who', null, () => pick());
const go = ibtn('chat', tr('Open the conversation'), () => send(), 'go');
bar.append(who, ta, go);

// ---- Who we are talking to. The one you picked; in a room without a pick, whoever was busy last; on the desk nothing is guessed, so nobody gets the wrong message
const valid = (t) => {
  const p = t && P(t.p);
  return !!p && (t.f ? usable().some(([f]) => f === t.f) : !!A(t.id, p));
};
const best = (p) => [...p.agents].sort((a, b) => busyAway(a) - busyAway(b) || b.last - a.last)[0];
function inside(p) {
  const a = best(p);
  const f = usable()[0]?.[0];
  return a ? { p: p.id, id: a.id } : f ? { p: p.id, f } : null;
}
function target() {
  if (valid(S.to) && (!S.room || S.to.p === S.room)) return S.to;
  return S.room && P() ? inside(P()) : null;
}

export function paint() {
  if (!S.world) return;
  const t = target();
  const p = t && P(t.p);
  const a = t?.id && A(t.id, p);
  const name = a ? a.name : t ? tr('New {0}', labelOf(t.f)) : tr('Who to talk to');
  const sig = JSON.stringify([name, S.room, p?.name, a?.state, a && busyAway(a), a?.job?.busy, wide()]);
  if (sig === bar.dataset.sig) return;
  bar.dataset.sig = sig;
  bar.style.setProperty('--c', t ? colorOf(a?.family || t.f) : 'var(--sub)');
  fill(who, t ? h('i.led') : icon('user', 17), h('b', null, name), t && !S.room ? h('small', null, p.name) : null, icon('up', 14));
  who.className = 'who' + (a ? ' s-' + a.state : '');
  who.setAttribute('aria-label', tr('Talking to {0}. Click to choose someone else', t ? tr('{1} in {0}', p.name, name) : tr('Nobody chosen')));
  ta.placeholder = !S.world.projects.length
    ? tr('Add a project first, then bring someone in')
    : !a
      ? t
        ? tr('Say the first thing and it sits down to work')
        : tr('Who should do what?')
      : busyAway(a)
        ? tr('Busy in your editor. Open it to have a look')
        : a.job?.busy
          ? tr('Add a word, it listens while it works')
          : tr('What should it do?');
}
const kind = () => {
  const on = !!ta.value.trim();
  fill(go, icon(on ? 'send' : 'chat'));
  go.title = on ? tr('Send') : tr('Open the conversation');
  go.setAttribute('aria-label', go.title);
};

// ---- The list: one section per project, with what each one is doing
function pick(then) {
  const all = S.world.projects;
  if (!all.length) return act.settings('projects');
  const here = P();
  const set = (t) => () => (choose(t), then ? then(t) : ta.focus());
  const rows = (p) => [
    p.name,
    ...p.agents.slice(0, here ? 9 : 4).map((a) => ({
      c: a.color,
      t: a.name,
      d: busyAway(a)
        ? tr('Busy in your editor, you can only watch for now')
        : clip(a.state === 'rest' && a.title ? `${doing(a)} · ${a.title}` : doing(a), 34),
      on: S.to?.p === p.id && S.to.id === a.id,
      f: set({ p: p.id, id: a.id }),
    })),
    usable().length
      ? { icon: 'plus', t: tr('Bring in someone new'), f: () => hire(p, set) }
      : { icon: 'plus', t: tr('Connect an agent first'), f: () => act.settings('agents') },
  ];
  menu(bar, [...(here ? rows(here) : []), ...all.filter((p) => p !== here).flatMap(rows)]);
}
const hire = (p, set) =>
  menu(bar, [tr('{0}: who should come in?', p.name), ...usable().map(([f, a]) => ({ c: a.color, t: a.label, f: set({ p: p.id, f }) }))]);
function choose(t) {
  S.to = t;
  paint();
}
// The talk button on a project sign: picks someone in that project for you
export function aim(p) {
  const t = inside(p);
  if (!t) return act.settings('agents');
  choose(t);
  ta.focus();
}

function send() {
  const text = ta.value.trim();
  const t = target();
  if (!t) return pick(text ? send : (x) => talk(x, ''));
  ta.value = '';
  kind();
  ta.blur();
  talk(t, text);
}
function talk(t, text) {
  if (S.room !== t.p) act.go(t.p);
  if (t.f) return invite(t.f, { text, now: !!text });
  const a = A(t.id, P(t.p));
  if (text && busyAway(a)) toast(tr('{0} is busy in your editor. Your message stays in the box until it is done.', a.name), { secs: 9 });
  act.open('agent:' + t.id, { text, now: !!text });
}

ta.oninput = kind;
ta.onkeydown = (e) => {
  if (e.key === 'Escape') {
    e.stopPropagation();
    return ta.blur();
  }
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.keyCode === 229) return;
  e.preventDefault();
  send();
};
bar.onclick = (e) => e.target === bar && ta.focus();
export const focus = () => ta.focus();
