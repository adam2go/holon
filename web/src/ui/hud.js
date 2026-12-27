// The text floating over the picture: project signs, name tags, buttons around the edge
import { tr } from '../i18n.js';
import { $, ago, btn, clip, h, ibtn, fill } from '../dom.js';
import { icon, mug } from '../icons.js';
import { A, allWaits, cups, doing, gist, now, P, paged, PER, running, S, stuck, waits } from '../state.js';
import { act, menu, ui, wide } from './core.js';
import { tour } from './host.js';

const OBJ = { door: 'bell', board: 'board', table: 'chat', rack: 'box', rules: 'hand', cabinet: 'drawer', easel: 'brush' };
const cards = new Map();
const tags = new Map();
const kids = new Map();
const says = new Map();
const dots = {};
for (const k in OBJ) {
  dots[k] = btn('dot', [icon(OBJ[k], 15), h('span')], () => act.reach(k));
  dots[k].onpointerenter = () => ui.stage.hot(k);
  $('#tags').append(dots[k]);
}
const seat = btn('dot faint', [icon('plus', 15), h('span', null, tr('Bring someone in'))], () => act.open('seat:' + seat.dataset.i));
$('#tags').append(seat);
// Names of the two on the desk
const caps = [h('span.cap'), h('span.cap', null, tr('Host'))];
$('#cards').append(...caps);
// Hours left: one small cup per agent, no text; hover for all of them, click for details. Text only appears when one runs low
const fuel = $('#fuel');
fuel.onclick = () => act.open('coffee');
function mugs() {
  const L = cups();
  fuel.hidden = !L.length;
  const low = (c) => c.v != null && c.v < 0.15;
  const sig = JSON.stringify(L);
  if (sig === fuel.dataset.sig) return;
  fuel.dataset.sig = sig;
  const say = (c) => c.t || tr('not known yet');
  fuel.setAttribute('aria-label', tr('Hours left. ') + L.map((c) => `${c.label} ${say(c)}`).join(tr(', ')));
  fill(
    fuel,
    ...L.map((c) => h('span', { class: 'c' + (low(c) ? ' low' : '') }, mug(c.color, c.v, c.on), low(c) ? h('b', null, say(c)) : null)),
    h(
      'span.tip',
      null,
      h('small', null, tr('How long everyone can keep going')),
      ...L.map((c) =>
        h('span', { class: low(c) ? 'low' : '' }, h('i.led', { style: { '--c': c.color } }), h('b', null, c.label), h('em', null, say(c))),
      ),
    ),
  );
}

const sum = h('div.g', { id: 'sum', role: 'status' });
const crumb = h('div.g', { id: 'crumb' });
$('#left').append(crumb);
$('#right').append(
  sum,
  h(
    'div.g',
    null,
    ibtn('find', tr('Find people and things (⌘K)'), () => act.palette()),
    ibtn('sliders', tr('Settings (comma key)'), () => act.settings()),
  ),
);
export function foot() {
  const u = S.world?.ui || {};
  const n = pages();
  const tight = !wide() && !S.room && n > 1; // In narrow windows paging matters more; sound and rewind are also in the settings and ⌘K
  const flip = (d) => () => ((S.page = (S.page + d + n) % n), (ui.quiet = true), act.apply());
  fill(
    $('#foot'),
    !S.room && n > 1
      ? h(
          'span.pager',
          null,
          ibtn('back', tr('Previous page'), flip(-1)),
          h('small', null, `${S.page + 1} / ${n}`),
          ibtn('back', tr('Next page'), flip(1), 'next'),
        )
      : null,
    tight ? null : ibtn(u.sound ? 'sound' : 'mute', u.sound ? tr('Turn sound off') : tr('Turn sound on'), () => act.set({ sound: !u.sound })),
    tight
      ? null
      : S.room
        ? ibtn('hand', tr('Back to the whole desk (space bar)'), () => act.recentre())
        : ibtn('rewind', tr('What did I miss?'), () => act.reel()),
  );
}

export function paint() {
  const w = S.world;
  if (!w) return;
  const all = w.projects.flatMap((p) => p.agents);
  const n = (s) => all.filter((a) => a.state === s).length;
  const p = P();
  const seg = (num, t, f, cls = '') => (num ? h('button' + cls, { type: 'button', onclick: f }, h('b', null, num), t) : null);
  const nw = allWaits().length;
  const first = (s) => {
    const q = w.projects.find((x) => x.agents.some((a) => a.state === s));
    act.goto(q.id, 'agent:' + q.agents.find((a) => a.state === s).id);
  };
  const L = [
    seg(n('work'), tr('working'), () => first('work')),
    S.reel ? null : seg(n('done'), wide() ? tr('done, have a look') : tr('done'), () => first('done')),
    S.reel ? null : seg(nw, wide() ? tr('for you to decide') : tr('for you'), () => act.open('tray'), '.hot'),
  ].filter(Boolean);
  fill(sum, ...(L.length ? L : [h('span', null, tr('Everyone is resting'))]));
  crumb.hidden = !p;
  if (p)
    fill(
      crumb,
      btn('', [icon('back', 16), tr('Desk')], () => act.go(null)),
      btn('here', [h('span', null, p.name), icon('down', 14)], (e) => rooms(e.currentTarget)),
      ibtn('open', tr('Open this project in the editor'), () => act.editor(p)),
    );
  $('#line b').textContent = p?.line.t || '';
  $('#line span').textContent = p?.line.next ? tr('Next: ') + p.line.next.split('\n')[0] : '';
  $('#line').title = tr('Drag it onto someone to hand it over');
  const wn = $('#warn');
  wn.hidden = !S.offline;
  wn.textContent = tr('The office is not answering. This is the last picture we have, reconnecting…');
  document.title = (nw ? `(${nw}) ` : '') + (p ? p.name : tr('Office'));

  // On the desk: one sign per project
  const show = paged();
  for (const [id, d] of cards)
    if (!show.some((x) => x.id === id)) {
      d.remove();
      cards.delete(id);
    }
  for (const q of show) {
    let d = cards.get(q.id);
    if (!d) {
      d = h('div.card.g', { onclick: (e) => !e.target.closest('button') && act.go(q.id) });
      d.onpointerenter = () => ui.stage.hover(q.id);
      d.onpointerleave = () => ui.stage.hover(null);
      $('#cards').append(d);
      cards.set(q.id, d);
    }
    const wt = S.reel ? 0 : waits(q).length;
    const on = q.agents.filter((a) => a.state !== 'rest');
    const off = q.agents.length - on.length;
    const sig = JSON.stringify([q.name, wt, on.map((a) => [a.name, a.color, doing(a), a.state]), off, on.length ? '' : ago(q.last, now()), !!S.reel]);
    if (d.dataset.sig === sig) continue;
    d.dataset.sig = sig;
    const run = on.filter((a) => a.state === 'work');
    d.classList.toggle('quiet', !on.length);
    d.classList.toggle('live', run.length > 0);
    d.style.setProperty('--c1', run[0]?.color || '#fff');
    d.style.setProperty('--c2', run[1]?.color || run[0]?.color || '#fff');
    fill(
      d,
      h(
        'h2',
        null,
        btn('name', [q.name, on.length > 2 ? h('small', null, tr('{0} here', on.length)) : null], () => act.go(q.id), {
          title: tr('Go into this room'),
        }),
        wt ? btn('pill', tr('For you: {0}', wt), () => act.goto(q.id, 'door')) : null,
        S.reel ? null : ibtn('chat', tr('Talk to someone in {0}', q.name), () => act.aim(q)),
      ),
      ...on.slice(0, 2).map((a) =>
        btn('man s-' + a.state, [h('i.led'), h('b', null, a.name), h('span', null, doing(a))], () => act.goto(q.id, 'agent:' + a.id), {
          style: { '--c': a.color },
          title: tr('Talk to {0}', a.name),
        }),
      ),
      on.length
        ? ''
        : h(
            'p.more',
            null,
            S.reel
              ? tr('Nobody here')
              : off
                ? tr('{0} resting, last active {1}', off, ago(q.last, now()))
                : tr('Nobody yet, go in and bring someone'),
          ),
    );
  }
  caps[0].textContent = w.ui.me?.name || tr('You');
  mugs();

  // In a room: a tag for each person
  const here = p ? p.agents.slice(0, 4) : [];
  for (const [id, d] of tags)
    if (!here.some((a) => a.id === id)) {
      d.remove();
      tags.delete(id);
    }
  for (const a of here) {
    let d = tags.get(a.id);
    if (!d) {
      d = btn('tag g', [h('i.led'), h('b'), h('span')], () => act.reach('agent:' + a.id));
      d.onpointerenter = () => ui.stage.hot('agent:' + a.id);
      d.onpointerleave = () => ui.stage.hot(null);
      $('#tags').append(d);
      tags.set(a.id, d);
    }
    d.className = `tag g s-${a.state}${stuck(a) ? ' s-stuck' : ''}${d.classList.contains('on') ? ' on' : ''}`;
    d.style.setProperty('--c', a.color);
    if (d.children[1].textContent !== a.name) d.children[1].textContent = a.name;
    const t = doing(a);
    if (d.lastChild.textContent !== t) d.lastChild.textContent = t;
  }
  // Helpers get a smaller tag
  const hs = here.flatMap((a) => running(a).map((k) => ({ a, k, key: a.id + '/' + k.id })));
  for (const [id, d] of kids)
    if (!hs.some((x) => x.key === id)) {
      d.remove();
      kids.delete(id);
    }
  for (const { a, k, key } of hs) {
    let d = kids.get(key);
    if (!d) {
      d = btn('tag g kid s-work', [h('i.led'), h('b'), h('span')], () => act.open('kid:' + key));
      d.onpointerenter = () => ui.stage.hot('kid:' + key);
      d.onpointerleave = () => ui.stage.hot(null);
      $('#tags').append(d);
      kids.set(key, d);
    }
    d.style.setProperty('--c', a.color);
    d.children[1].textContent = clip(k.task || k.name || tr('Helpers'), 12);
    d.lastChild.textContent = hs.length > 2 ? '' : k.act?.t || '';
  }
  if (p) {
    const wt = waits(p).length;
    const txt = {
      door: wt && !S.reel ? tr('For you: {0}', wt) : '',
      board: tr('Board {0}', p.cards.length),
      table: p.talks.length ? tr('Talks {0}', p.talks.length) : '',
      rack: p.rack.length ? tr('Results') : '',
      rules: p.rules.length ? tr('Rules') : '',
      cabinet: tr('Earlier conversations'),
      easel: ui.pictures?.[p.id] ? tr('Pictures') : '',
    };
    for (const k in dots) {
      dots[k].lastChild.textContent = txt[k];
      dots[k].dataset.on = !!txt[k];
      dots[k].classList.toggle('hot', k === 'door' && wt > 0);
      dots[k].classList.toggle('faint', !/door|board/.test(k));
    }
    seat.dataset.on = here.length < p.seats && !S.reel;
  }
  foot();
}
// Move to another room
function rooms(at) {
  menu(at, [
    ...S.world.projects.map((p) => ({
      icon: p.agents.some((a) => a.state === 'work') ? 'play' : 'folder',
      t: p.name,
      d: waits(p).length ? tr('For you: {0}', waits(p).length) : '',
      on: p.id === S.room,
      f: () => act.go(p.id),
    })),
    '-',
    { icon: 'plus', t: tr('Add a project'), f: () => act.settings('projects') },
  ]);
}

// New words pop up over the head of whoever said them
// Names of things light up briefly when you enter, then only what matters stays; hover or walk up to see the rest
let fresh = 0;
let point = null;
export const entered = () => (fresh = performance.now() + 5200);
let pointRoom = null;
export const pointAt = (k, room) => ([point, pointRoom] = [k, room]);
const heard = {};
export function chatter() {
  for (const p of S.world.projects)
    for (const a of p.agents) {
      const id = p.id + '|' + a.id;
      const g = gist(a, 46);
      const was = heard[id];
      heard[id] = g;
      if (
        was === undefined ||
        was === g ||
        !g ||
        S.reel ||
        a.state === 'rest' ||
        says.size > 2 ||
        (S.room && S.room !== p.id) ||
        (S.dlg && S.dlg.id === a.id)
      )
        continue;
      let d = says.get(id)?.d;
      if (!d) {
        d = h('div.say');
        $('#tags').append(d);
      }
      fill(d, h('b', null, a.name), h('span', null, g));
      says.set(id, { d, p: p.id, a: a.id, end: performance.now() + 8000 });
    }
}

// ---- Every frame: put the text where it belongs and keep it from overlapping
export function float(ms) {
  const st = ui.stage;
  const W = innerWidth;
  const H = innerHeight;
  const free = !S.key && !S.dlg && !tour;
  const desk = !S.room && !S.key;
  // Signs follow the size of the model and cover its front corner
  if (!S.room) $('#cards').style.setProperty('--w', Math.round(Math.min(st.gap - 12, Math.max(236, Math.min(340, st.gap * 0.76)))) + 'px');
  const put = (d, x, y) => (d.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`);
  for (const [id, d] of cards) {
    d.classList.toggle('on', desk);
    if (S.room) continue;
    const [x, y] = st.spot(id, 'card');
    const w = d.offsetWidth;
    put(d, Math.max(8, Math.min(W - w - 8, x - w / 2)), y - (W < 860 ? 12 : 22));
  }
  caps.forEach((d, i) => {
    d.classList.toggle('on', desk && !S.reel);
    if (S.room) return;
    const [x, y] = st.feetAt(!i);
    put(d, x - d.offsetWidth / 2, y + 6);
  });
  const used = [];
  const items = [];
  if (S.room) {
    for (const [id, d] of tags)
      items.push({ d, k: 'agent:' + id, on: (free && !says.has(S.room + '|' + id)) || (d.classList.contains('aim') && !tour) });
    for (const [id, d] of kids) items.push({ d, k: 'kid:' + id, on: free });
    for (const k in dots)
      items.push({
        d: dots[k],
        k,
        on:
          free &&
          dots[k].dataset.on === 'true' &&
          (ms < fresh || k === 'board' || k === 'door' || near === k || point === k || dots[k].matches(':hover,:focus-visible')),
      });
    const i = [0, 1, 2, 3].find((i) => !st.debug(S.room)?.figs.size || ![...st.debug(S.room).figs.values()].some((a) => a.desk === i));
    seat.dataset.i = i ?? 0;
    items.push({ d: seat, k: 'seat:' + (i ?? 0), on: free && i != null && seat.dataset.on === 'true' });
  } else for (const d of [...tags.values(), ...kids.values(), ...Object.values(dots), seat]) d.classList.remove('on');
  for (const it of items) [it.x, it.y] = st.spot(S.room, it.k);
  for (const { d, x, y, on } of items.sort((a, b) => b.y - a.y)) {
    d.classList.toggle('on', on);
    if (!on) continue;
    const w = d.offsetWidth;
    const hh = d.offsetHeight;
    const bx = Math.max(w / 2 + 10, Math.min(W - w / 2 - 10, x));
    let by = y - 6;
    for (const u of used) if (Math.abs(u.x - bx) < (u.w + w) / 2 + 5 && by > u.y - u.h - 5 && by - hh < u.y) by = u.y - u.h - 6;
    by = Math.max(hh + 70, by);
    used.push({ x: bx, y: by, w, h: hh });
    put(d, bx - w / 2, by - hh);
  }
  for (const [id, s] of says) {
    if (ms > s.end || !P(s.p) || !A(s.a, P(s.p))) {
      s.d.remove();
      says.delete(id);
      continue;
    }
    const on = (!S.room || S.room === s.p) && free && paged().some((p) => p.id === s.p);
    s.d.classList.toggle('on', on && ms < s.end - 300);
    if (!on) continue;
    const [x, y] = st.spot(s.p, 'agent:' + s.a);
    put(s.d, Math.max(10, Math.min(W - s.d.offsetWidth - 10, x - 26)), Math.max(66, y - (S.room ? 44 : 8) - s.d.offsetHeight));
  }
  const T = $('#talk');
  if (T.classList.contains('on')) {
    const [x, y] = st.hostAt();
    const w = T.offsetWidth;
    const hh = T.offsetHeight;
    // In a room the bubble picks the spot that covers the fewest people, and never you
    const at = {
      left: [x - w - 34, y - hh * 0.5 - 6],
      right: [x + 34, y - hh * 0.5 - 6],
      top: [x - w / 2, y - hh - 26],
    };
    for (const k in at) at[k] = [Math.max(14, Math.min(W - w - 14, at[k][0])), Math.max(70, Math.min(H - hh - (S.room ? 84 : 14), at[k][1]))];
    let side = 'top';
    if (S.room && !tour) {
      const u = st.unit;
      const bodies = [st.youAt(), ...(P()?.agents || []).slice(0, 4).map((a) => st.spot(S.room, 'agent:' + a.id))];
      const cost = (k) => {
        const [l, t] = at[k];
        const hit = bodies.map(([a, b], i) => {
          const ox = Math.min(l + w, a + u * 0.5) - Math.max(l, a - u * 0.5);
          const oy = Math.min(t + hh, b + u * 1.6) - Math.max(t, b);
          return ox > 0 && oy > 0 ? ox * oy * (i ? 1 : 2) : 0;
        });
        return hit.reduce((a, b) => a + b, 0) - (T.dataset.side === k ? u * u * 0.4 : 0);
      };
      side = Object.keys(at).sort((a, b) => cost(a) - cost(b))[0];
    }
    T.dataset.side = side;
    const [bx, by] = at[side];
    T.style.setProperty('--ty', Math.max(22, Math.min(hh - 22, y - by)) + 'px');
    T.style.setProperty('--tx', Math.max(26, Math.min(w - 26, x - bx)) + 'px');
    put(T, bx, by);
  }
  prompt(free);
  document.documentElement.dataset.night = st.sky.night > 0.55;
}
// Next to something: hint that E opens it
const VERB = {
  board: tr('See the board'),
  door: tr('See what waits for you'),
  rack: tr('See the results'),
  table: tr('See the discussion'),
  rules: tr('See the rules'),
  cabinet: tr('Look through earlier conversations'),
  coffee: tr('See hours left'),
  easel: tr('See the pictures'),
  player: tr('Music on or off'),
  cat: tr('Pet the cat'),
  host: tr('Ask the host'),
};
let near = null;
export const nearest = () => near;
let every = 0;
function prompt(free) {
  if (++every % 6 === 0) near = free && S.room && wide() ? ui.stage.nearest() : null;
  const b = $('#prompt');
  // Hovering over someone on the desk: a click talks to them
  const far = !S.room && free && !S.reel && pointRoom && point?.startsWith('agent:') ? A(point.slice(6), P(pointRoom)) : null;
  b.classList.toggle('on', !!far || (!!near && free));
  if (far) {
    const t = tr('Talk to {0}', far.name);
    if (b.dataset.t !== t) fill(b, icon('chat', 15), t);
    b.dataset.t = t;
    const [x, y] = ui.stage.spot(pointRoom, point);
    b.style.transform = `translate(${x - b.offsetWidth / 2}px,${y - 36}px)`;
    return;
  }
  if (!near || !free) return;
  const t = near.startsWith('agent:')
    ? tr('Talk to {0}', A(near.slice(6))?.name || tr('it'))
    : near.startsWith('kid:')
      ? tr('See what the helper is doing')
      : VERB[near] || tr('Have a look');
  if (b.dataset.t !== t) {
    b.dataset.t = t;
    fill(b, h('kbd', null, 'E'), t);
  }
  const [x, y] = ui.stage.youAt();
  b.style.transform = `translate(${x + 18}px,${y - 12}px)`;
}
export const aim = (id) => tags.forEach((d, k) => d.classList.toggle('aim', k === id));
export const pages = () => Math.ceil((S.world?.projects.length || 0) / PER);
