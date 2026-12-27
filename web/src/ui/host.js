// The host only reports what the records say and never makes things up. A real host can take over from here later. The tour and the rewind live here too
import { tr } from '../i18n.js';
import { $, ago, btn, clip, clock, h, lbtn, fill } from '../dom.js';
import { icon } from '../icons.js';
import { get } from '../net.js';
import { play } from '../sound.js';
import { allWaits, colorOf, crew, doing, gist, labelOf, left, now, P, S, stuck, running } from '../state.js';
import { act, calm, ui, view, wide } from './core.js';

const T = $('#talk');
let typing = 0;
let hush = 0;
export let tour = null;

export function speak(text, chips = [], keep = 0) {
  clearInterval(typing);
  const t = $('p', T);
  const c = $('nav', T);
  T.classList.add('on');
  c.replaceChildren();
  let i = 0;
  const fin = () => {
    clearInterval(typing);
    t.textContent = text;
    fill(c, ...chips.filter(Boolean).map(([l, f, cls]) => btn(cls || '', l, () => (play('tap'), f()))));
  };
  hush = keep ? performance.now() + keep : 0;
  ui.stage.talk(Math.min(4, text.length * 0.045));
  T.onclick = (e) => e.target.tagName !== 'BUTTON' && fin();
  if (calm()) return fin();
  t.textContent = '';
  typing = setInterval(() => {
    t.textContent = text.slice(0, ++i);
    if (i >= text.length) fin();
  }, 24);
}
export function shush() {
  clearInterval(typing);
  hush = 0;
  T.classList.remove('on');
  ui.stage.talk(0);
}
export const tick = (ms) => hush && ms > hush && shush();
const names = (xs) =>
  xs.length < 2 ? xs[0] : xs.length < 3 ? tr('{0} and {1}', xs[0], xs[1]) : tr('{0}, {1} and more ({2} in all)', xs[0], xs[1], xs.length);
const by = (s) => S.world.projects.flatMap((p) => p.agents.filter((a) => a.state === s).map((a) => ({ p, a })));

export function brief() {
  const hr = new Date(now() * 1000).getHours();
  const hi =
    hr < 5 ? tr('It is late. ') : hr < 11 ? tr('Good morning. ') : hr < 13 ? tr('Hello. ') : hr < 18 ? tr('Good afternoon. ') : tr('Good evening. ');
  const uniq = (xs) => [...new Set(xs.map((x) => x.p.name))];
  const L = [];
  const ask = by('ask');
  const done = by('done');
  const work = by('work');
  const hold = work.filter((x) => stuck(x.a));
  const pend = S.world.projects.filter((p) => p.pend.length);
  if (!S.world.projects.length) return hi + tr('No projects yet. Add a folder to begin.');
  if (ask.length) L.push(tr('{1} in {0} has a question for you', ask[0].p.name, ask[0].a.name));
  if (hold.length) L.push(tr('{1} in {0} went quiet and may be waiting for your approval', hold[0].p.name, hold[0].a.name));
  if (done.length) L.push(tr('{0}: done, waiting for you to look', names(uniq(done))));
  if (!L.length && work.length) L.push(tr('{0}: in progress, all going well', names(uniq(work))));
  if (L.length < 2 && pend.length) L.push(tr('{0} has {1} {1|decision|decisions} for you', pend[0].name, pend[0].pend.length));
  const low = Object.keys(S.world.agents).find((f) => (crew(f)?.left ?? 1) < 0.15);
  if (low)
    L.push(
      crew(low).left <= 0.01
        ? tr('{0} is out of coffee, {1}', labelOf(low), left(low))
        : tr('{0} is running low ({1})', labelOf(low), left(low, true)),
    );
  return hi + (L.slice(0, 3).join(tr('; ')) || tr('all quiet, nothing is waiting for you')) + tr('.');
}
function roomBrief() {
  const p = P();
  const f = (s) => p.agents.filter((a) => a.state === s);
  const L = [];
  const [w, d, q] = [f('work'), f('done'), f('ask')];
  if (q.length) L.push(tr('{0} is at the door waiting for your answer', q[0].name));
  if (w.length) L.push(w.length === 1 ? tr('{0}: {1}', w[0].name, clip(doing(w[0]), 28)) : tr('{0} {0|person is|people are} working', w.length));
  const k = w.reduce((n, a) => n + running(a).length, 0);
  if (k) L.push(tr('{0} {0|helper|helpers} called in', k));
  if (d.length) L.push(tr('{0} finished {1} and is holding the result for you', d[0].name, ago(d[0].last, now())));
  if (!p.agents.length) L.push(tr('Nobody is here yet. Pick an empty desk and bring someone in'));
  if (!L.length) L.push(tr('Last worked in here {0}', ago(p.last, now())));
  if (L.length < 2 && p.pend.length) L.push(tr('{0} {0|thing|things} at the door for you to decide', p.pend.length));
  return L.join(tr('; ')) + tr('.');
}
export function greet(keep = 0) {
  if (S.room) return speak(roomBrief(), [], 9000);
  const some = S.world.projects.length;
  speak(
    brief(),
    some
      ? [
          [tr('Show me around'), startTour, 'main'],
          [tr('What did I miss?'), startReel],
        ]
      : [[tr('Add a project'), () => act.settings('projects'), 'main']],
    keep,
  );
}

// ---- The tour: stops only where there is something to see
function stops() {
  const X = [];
  for (const p of S.world.projects) {
    for (const a of p.agents.slice(0, 4)) {
      const at = { p: p.id, k: 'agent:' + a.id, by: a.id };
      const g = gist(a, 44);
      if (a.state === 'ask')
        X.push({ ...at, o: 0, t: tr('{0}. {1} asks you: "{2}"', p.name, a.name, clip(a.ask?.q || tr('something'), 50)), more: 1 });
      else if (stuck(a))
        X.push({
          ...at,
          o: 1,
          t: tr('{0}. {1} has been quiet for {2} min and may be waiting for your approval.', p.name, a.name, Math.round(a.hold / 60)),
          more: 1,
        });
      else if (a.state === 'done')
        X.push({ ...at, o: 2, t: tr('{0}. {1} finished {2}. ', p.name, a.name, ago(a.last, now())) + (g ? tr('It says: "{0}"', g) : ''), more: 1 });
      else if (a.state === 'limit')
        X.push({ ...at, o: 5, t: tr('{0}. {1} ran out of quota halfway, {2}.', p.name, a.name, left(a.family) || tr('waiting for the refill')) });
      else if (a.state === 'stopped')
        X.push({
          ...at,
          o: 4,
          t: tr('{0}. {1} stopped halfway {2}. ', p.name, a.name, ago(a.last, now())) + (g ? tr('Last words: "{0}"', g) : ''),
          more: 1,
        });
      else if (a.state === 'work')
        X.push({
          ...at,
          o: 6,
          t:
            tr('{0}. {1} is busy, {2} {2|step|steps} so far this turn. ', p.name, a.name, a.steps) +
            (running(a).length ? tr('{0} {0|helper|helpers} called in.', running(a).length) : g ? tr('Just said: "{0}"', g) : ''),
        });
    }
    if (p.pend.length)
      X.push({
        p: p.id,
        k: 'door',
        by: 'door',
        o: 3,
        t: tr('{1} {1|thing is|things are} waiting for you at the door of {0}. The latest: "{2}".', p.name, p.pend.length, clip(p.pend[0].t, 34)),
        more: 1,
      });
  }
  return X.sort((a, b) => a.o - b.o).slice(0, 7);
}
export function startTour() {
  const s = stops();
  if (!s.length) return speak(tr('All quiet, nothing to see.'), [], 5000);
  act.shut();
  tour = { s, i: -1 };
  next();
}
function next() {
  const x = tour.s[++tour.i];
  const n = tour.s.length;
  if (!x) {
    endTour();
    return speak(
      tr('That is all.'),
      [allWaits().length && [tr('See what is waiting for me'), () => (shush(), act.open('tray')), 'main'], [tr('Got it'), shush]],
      9000,
    );
  }
  act.page(x.p);
  S.room = x.p;
  act.paint();
  ui.stage.hover(null);
  view();
  ui.stage.view(x.p, x.k, wide() ? { l: 0, r: 0, t: 40, b: 40 } : { l: 0, r: 0, t: 120, b: 120 }, true);
  ui.stage.host({ k: 'in', room: x.p, by: x.by });
  shush();
  clearTimeout(tour.w);
  tour.w = setTimeout(
    () =>
      tour &&
      speak(x.t, [
        [tour.i < n - 1 ? tr('Next {0}/{1}', tour.i + 1, n) : tr('Done looking'), next, 'main'],
        x.more && [tr('See details'), () => (leaveTour(), act.goto(x.p, x.k))],
        [tr('Enough for now'), () => (endTour(), shush())],
      ]),
    calm() ? 0 : 900,
  );
}
export function leaveTour() {
  if (!tour) return;
  clearTimeout(tour.w);
  tour = null;
  shush();
}
function endTour() {
  leaveTour();
  act.go(null);
}

// ---- Rewind: replays the past 24 hours
const R = $('#reel');
let R_ = null;
export async function startReel() {
  shush();
  act.go(null);
  const cap = h('span', null, tr('Looking through the records'));
  const at = h('b');
  const done = h('div.fill');
  const bar = h('div.rbar', { role: 'slider', tabindex: 0, 'aria-label': tr('Rewind position'), 'aria-valuemin': 0, 'aria-valuemax': 100 }, done);
  const pp = btn('ib go', icon('pause'), () => toggle(), { 'aria-label': tr('Play or pause') });
  fill(R, pp, h('div.mid', null, h('div.cap', null, at, cap), bar), lbtn('x', tr('Back to now'), endReel));
  R.classList.add('on');
  document.body.dataset.reel = 'true';
  let r;
  try {
    r = await get('rewind', { hours: 24 });
  } catch {
    endReel();
    return speak(tr('Could not find the records. Try again later.'), [], 5000);
  }
  const E = [];
  for (const p in r.log) for (const a in r.log[p]) for (const e of r.log[p][a]) E.push({ t: e[0], p, a, s: e[1], k: e[2], w: e[3] });
  E.sort((x, y) => x.t - y.t);
  if (E.length < 3) {
    endReel();
    return speak(tr('Nobody did anything in the past day.'), [], 5000);
  }
  // Fast through quiet hours, slower while people worked
  const w = E.map((e, i) => (i ? 0.1 + Math.min(1, (e.t - E[i - 1].t) / 240) * 0.55 : 0));
  const sum = w.reduce((a, b) => a + b, 0);
  const len = Math.min(48, Math.max(14, sum));
  let c = 0;
  E.forEach((e, i) => (e.v = c += (w[i] * len) / sum));
  let lastV = -1;
  for (const e of E)
    if (e.s !== 'work' || e.v - lastV > len / 150) {
      const x = h('i', { class: e.s === 'work' ? '' : 'big', style: { '--c': colorOf(e.a.replace(/\d+$/, '')) } });
      x.style.left = (e.v / (len + 1.2)) * 100 + '%';
      bar.append(x);
      lastV = e.v;
    }
  S.reel = R_ = { E, len: len + 1.2, v: 0, on: true, i: -1, at, cap, done, bar, pp };
  const seek = (x) => {
    const b = bar.getBoundingClientRect();
    R_.v = Math.max(0, Math.min(1, (x - b.left) / b.width)) * R_.len;
    R_.i = -1;
    ui.quiet = true;
    show();
  };
  bar.onpointerdown = (e) => {
    bar.setPointerCapture(e.pointerId);
    seek(e.clientX);
    bar.onpointermove = (m) => seek(m.clientX);
  };
  bar.onpointerup = bar.onpointercancel = () => (bar.onpointermove = null);
  bar.onkeydown = (e) => {
    const d = { ArrowLeft: -2, ArrowRight: 2 }[e.key];
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    R_.v = Math.max(0, Math.min(R_.len, R_.v + d));
    ui.quiet = true;
    show();
  };
  ui.quiet = true;
  show();
  pp.focus({ preventScroll: true });
}
function toggle() {
  if (!R_) return;
  if (R_.v >= R_.len) R_.v = 0;
  R_.on = !R_.on;
  fill(R_.pp, icon(R_.on ? 'pause' : 'play'));
}
export function reelTick(dt) {
  if (!R_?.on) return;
  R_.v += dt;
  if (R_.v >= R_.len) {
    R_.v = R_.len;
    toggle();
  }
  show();
}
function show() {
  const { E } = R_;
  let i = -1;
  while (i + 1 < E.length && E[i + 1].v <= R_.v) i++;
  R_.done.style.width = (R_.v / R_.len) * 100 + '%';
  R_.bar.setAttribute('aria-valuenow', Math.round((R_.v / R_.len) * 100));
  if (i === R_.i) return;
  R_.i = i;
  // Builds a past world from how things were then
  const t = i >= 0 ? E[i].t : E[0].t - 60;
  const st = {};
  for (const e of E.slice(0, i + 1)) st[e.p + '|' + e.a] = e;
  const live = S.live;
  S.world = {
    ...live,
    now: t,
    projects: live.projects.map((p) => ({
      ...p,
      pend: [],
      agents: p.agents
        .filter((a) => E.some((e) => e.p === p.id && e.a === a.id) || a.state === 'rest')
        .map((a) => {
          const e = st[p.id + '|' + a.id];
          const s = !e ? 'rest' : e.s === 'work' && t - e.t > 900 ? 'rest' : e.s;
          return {
            ...a,
            state: s,
            ask: s === 'ask' ? { q: e.w } : null,
            hold: 0,
            helpers: [],
            todo: null,
            job: null,
            last: e?.t || p.born,
            acts: e ? [{ k: e.k, t: e.w, at: t }] : [],
          };
        }),
    })),
  };
  R_.at.textContent = clock(t);
  const e = E[i];
  const p = e && live.projects.find((x) => x.id === e.p);
  R_.cap.textContent = e ? tr('{0} · {1}: {2}', p?.name || '', p?.agents.find((a) => a.id === e.a)?.name || '', e.w || '') : '';
  document.documentElement.dataset.hour = '';
  act.hour?.(new Date(t * 1000));
  act.apply();
}
export function endReel() {
  R.classList.remove('on');
  document.body.dataset.reel = 'false';
  if (!R_) return;
  R_ = S.reel = null;
  S.world = S.live;
  ui.quiet = true;
  act.hour?.();
  act.apply();
}
