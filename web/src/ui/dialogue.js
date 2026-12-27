// The conversation: talk to someone in a room, watch the work, approve steps, hand over new work
import { tr } from '../i18n.js';
import { $, ago, btn, clip, h, ibtn, lbtn, fill } from '../dom.js';
import { icon, WORK } from '../icons.js';
import { diff, md } from '../md.js';
import { get, picture, post, upload } from '../net.js';
import { play } from '../sound.js';
import { A, busyAway, colorOf, doing, labelOf, now, P, running, S } from '../state.js';
import { act, menu, oops, run, toast, ui, view } from './core.js';

export const MODES = {
  plan: [tr('Look only'), tr('Reads files and makes a plan, changes nothing')],
  ask: [tr('Ask every time'), tr('Asks before changing files or running commands')],
  edit: [tr('Edit freely'), tr('Changes files on its own, still asks before running commands')],
  auto: [tr('Hands off'), tr('Interrupts you as little as possible, its own safety checks stay on')],
};
let D = null; // The conversation in progress
const box = $('#dlg');
const opened = new Set(); // Which steps are unfolded
const keyOf = (p, id) => p + '|' + id;

// ---- Opening and closing
// now: send right away without another key press
export async function talkTo(id, { text = '', fresh = false, now: at1 = false } = {}) {
  const p = P();
  const a = A(id, p);
  if (!a) return;
  start({ project: p.id, id, key: 'agent:' + id, family: a.family, seat: id, sid: a.sid, fresh });
  if (text) put(text);
  await load();
  if (at1 && D?.id === id && !elsewhere()) send();
  if (a.state === 'done') post('seen', { project: p.id, id }).catch(() => {});
}
// Someone new: there is no session yet, it starts with the first message
export function invite(family, { text = '', now: at1 = false } = {}) {
  const p = P();
  const used = new Set(p.agents.filter((a) => a.family === family).map((a) => +a.id.replace(/^.*?(\d+)$/, '$1')));
  let n = 1;
  while (used.has(n)) n++;
  start({ project: p.id, id: '', key: null, family, seat: family + n, sid: '', fresh: true });
  if (text) put(text);
  draw();
  $('textarea', box)?.focus();
  if (at1) send();
}
function start(x) {
  if (D) save();
  D = { talk: [], live: '', liveId: '', think: '', caps: {}, images: [], when: 'now', nodes: [], loading: !!x.sid && !x.fresh, all: false, ...x };
  D.draft = S.drafts.get(keyOf(D.project, D.id || D.family)) || '';
  S.dlg = D;
  S.key = null;
  S.to = x.id ? { p: x.project, id: x.id } : { p: x.project, f: x.family };
  box.classList.add('on');
  box.inert = false;
  frame();
  draw();
  view();
  play('open');
  setTimeout(() => D && innerWidth > 859 && $('textarea', box)?.focus({ preventScroll: true }), 60);
}
function save() {
  const x = $('textarea', box);
  const t = (x ? x.value : D.draft) || '';
  const k = keyOf(D.project, D.id || D.family);
  t ? S.drafts.set(k, t) : S.drafts.delete(k);
}
export function hang() {
  if (!D) return false;
  save();
  D = S.dlg = null;
  box.classList.remove('on');
  box.inert = true;
  play('close');
  return true;
}
function put(t) {
  D.draft = t; // No input box while it is busy elsewhere: keep the text and put it back when the box returns
  const x = $('textarea', box);
  if (x) x.value = t;
}
async function load() {
  const d = D;
  if (!d?.sid || d.fresh) return;
  try {
    const r = await get('talk', { project: d.project, sid: d.sid });
    if (D !== d || d.fresh) return;
    d.talk = r.talk;
    d.job = r.job;
    d.caps = r.caps || {};
    d.thin = r.thin;
    d.live = r.job?.live || '';
    d.think = r.job?.think || '';
  } catch (e) {
    if (D === d) oops(e);
  }
  d.loading = false;
  d.at = agent()?.last;
  draw();
}
const agent = () =>
  D &&
  P(D.project)?.agents.find(
    (a) => (D.sid && (a.sid === D.sid || a.job?.id === D.sid || (D.jobId && a.job?.id === D.jobId))) || (D.id && a.id === D.id),
  );

// ---- Changes from the server
export function onState() {
  if (!D) return;
  const a = agent();
  if (a && !D.fresh) {
    if (a.id !== D.id) {
      D.id = D.seat = a.id;
      D.key = 'agent:' + a.id;
      S.to = { p: D.project, id: a.id };
      view();
    }
    if (a.sid !== D.sid) {
      D.sid = a.sid;
      load();
    } else if (!a.job?.busy && a.last !== D.at && !D.wait) {
      // Conversations held elsewhere have no live stream, so their record is read again now and then
      D.wait = setTimeout(() => {
        if (D) D.wait = 0;
        load();
      }, 1200);
    }
    if (a.job) D.job = a.job;
  }
  head();
  asks();
  foot();
}
export function onJob(j) {
  if (!D || !(j.id === D.jobId || (D.sid && (j.sid === D.sid || j.id === D.sid)))) return;
  const was = D.job?.busy;
  D.job = { ...D.job, ...j };
  D.jobId = j.id;
  if (j.sid && j.sid !== D.sid) D.sid = j.sid;
  if (!j.busy) D.live = D.think = '';
  if (was && !j.busy) D.nodes = [];
  draw();
}
export function onEvent(e) {
  if (!D || !(e.job === D.jobId || e.sid === D.sid) || D.fresh) return;
  D.jobId = e.job;
  const it = () => {
    if (!D.talk.length || D.talk.at(-1).who === 'you') D.talk.push({ who: 'it', t: '', at: Date.now() / 1000, acts: [] });
    return D.talk.at(-1);
  };
  const find = () => D.talk.at(-1)?.acts.findLast((a) => a._id === e.id);
  if (e.k === 'delta') {
    if (D.liveId !== e.id) [D.liveId, D.live] = [e.id, ''];
    D.live += e.text;
    return tail();
  }
  if (e.k === 'think') {
    D.think = (D.think + e.text).slice(-600);
    return tail();
  }
  if (e.k === 'message') {
    D.live = D.think = '';
    D.talk.push({ who: 'it', t: e.text, at: Date.now() / 1000, acts: [] });
  }
  if (e.k === 'tool') {
    D.think = '';
    it().acts.push({ ...e.a, _id: e.id, _on: true });
  }
  if (e.k === 'tool_end') {
    const a = find();
    if (a) Object.assign(a, e.a, { _on: false });
    if (e.a.image) act.painted?.(D.project, e.a.image);
  }
  if (e.k === 'out') {
    const a = find();
    if (a) a.out = ((a.out || '') + e.text).slice(-2500);
  }
  body();
}

// ---- Drawing
let H, B, Q, F;
function frame() {
  H = h('div.dhead');
  B = h('div.dbody', { tabindex: 0, 'aria-label': tr('Conversation') });
  Q = h('div');
  Q.style.display = 'contents';
  F = h('div.dfoot');
  F.sig = null;
  fill(box, H, B, Q, F);
  B.onscroll = () => D && (D.stay = B.scrollHeight - B.scrollTop - B.clientHeight > 60);
}
function draw() {
  if (!D) return;
  box.style.setProperty('--c', colorOf(D.family));
  head();
  body();
  asks();
  foot();
}
const busy = () => !!D.job?.busy;
const elsewhere = () => {
  const a = agent();
  return !D.fresh && a && !busy() && busyAway(a);
};
function head() {
  const a = agent();
  const ctx = !D.fresh && a?.ctx;
  const full = ctx ? Math.min(1, ctx[0] / ctx[1]) : 0;
  const sig = JSON.stringify([a?.name, a && doing(a), ctx, D.fresh, box.className, D.job?.note?.at]);
  if (sig === H.sig) return;
  H.sig = sig;
  fill(
    H,
    h('span.plate', null, a?.name || labelOf(D.family)),
    h(
      'span.now',
      null,
      D.fresh
        ? a
          ? tr('New topic: start fresh, without the earlier conversation')
          : tr('New here, not started yet')
        : a
          ? `${D.job?.asks?.[0] ? tr('Waiting for your OK') : doing(a)}${a.state === 'rest' || a.state === 'done' ? ` · ${clip(a.title, 40)}` : ''}`
          : '',
    ),
    ctx &&
      btn(
        'bagm' + (full > 0.85 ? ' full' : ''),
        [icon('bag', 16), h('i', null, h('b', { style: { width: Math.round(full * 100) + '%' } })), h('span', null, Math.round(full * 100) + '%')],
        (e) => bag(e.currentTarget),
        {
          title: tr('Memory {0}% used', Math.round(full * 100)),
          'aria-label': tr('Memory {0}% used', Math.round(full * 100)),
        },
      ),
    a && ibtn('dots', tr('More'), (e) => more(e.currentTarget)),
    ibtn(box.classList.contains('tall') ? 'down' : 'up', box.classList.contains('tall') ? tr('Make it shorter') : tr('Make it taller'), () => {
      box.classList.toggle('tall');
      head();
      B.scrollTop = B.scrollHeight;
    }),
    ibtn('x', tr('Close'), () => act.shut()),
  );
}
function bag(at) {
  const [u, n] = agent().ctx;
  const k = (x) => (x >= 1e6 ? (x / 1e6).toFixed(1).replace('.0', '') + 'M' : Math.round(x / 1000) + 'K');
  menu(at, [
    tr('Memory used: {0} / {1} tokens', k(u), k(n)),
    D.job?.can?.compact && !busy()
      ? {
          icon: 'bag',
          t: tr('Tidy up its memory'),
          d: tr('Condenses the earlier conversation to free up room'),
          f: run(() => post('do', { job: D.job.id, what: 'compact' })),
        }
      : null,
    { icon: 'plus', t: tr('New topic'), d: tr('Starts a new conversation from scratch'), f: anew },
  ]);
}
function more(at) {
  const a = agent();
  const ed = P(D.project).editor;
  menu(at, [
    a.open && {
      icon: 'open',
      t: tr('See this conversation in the editor'),
      d: ed === 'vscode' ? tr('Open in VS Code') : '',
      f: run(() => post('goto', { project: D.project, sid: D.sid })),
    },
    { icon: 'plus', t: tr('New topic'), d: tr('Starts a new conversation from scratch'), f: anew },
    D.job?.can?.review &&
      !busy() && { icon: 'eye', t: tr('Review uncommitted changes'), f: run(() => post('do', { job: D.job.id, what: 'review' })) },
    D.job?.can?.compact && !busy() && { icon: 'bag', t: tr('Tidy up its memory'), f: run(() => post('do', { job: D.job.id, what: 'compact' })) },
    '-',
    { icon: 'drawer', t: tr('Earlier conversations'), f: () => act.open('cabinet') },
    { icon: 'edit', t: tr('Rename or dress up'), f: () => act.dress(a.id) },
  ]);
}
function anew() {
  save();
  Object.assign(D, { fresh: true, talk: [], live: '', think: '', job: null, jobId: '', nodes: [], sid: '' });
  F.sig = null;
  draw();
  $('textarea', box)?.focus();
}

function body() {
  const T = D.talk;
  const last = T.length - 1;
  const on = busy() || elsewhere();
  const kids = [];
  if (D.loading) kids.push(h('p.dim', null, tr('Looking through the records…')));
  else if (D.fresh || !T.length) kids.push(welcome());
  T.forEach((e, i) => {
    const sig = JSON.stringify(e) + (i === last && on) + opened.size;
    const old = D.nodes[i];
    if (old?.sig === sig) return kids.push(old.n);
    D.nodes[i] = { sig, n: entry(e, i === last && on) };
    kids.push(D.nodes[i].n);
  });
  D.nodes.length = T.length;
  D.tailN = h('div.it');
  kids.push(D.tailN);
  // Replace only the nodes that changed, so selections and scroll position survive
  const have = [...B.childNodes];
  if (have.length !== kids.length || kids.some((k, i) => k !== have[i])) fill(B, ...kids);
  tail();
}
function welcome() {
  if (D.thin) return h('p.dim', null, tr('This conversation is kept inside its own program, so not all of it shows here. You can simply carry on.'));
  const goals = P(D.project).cards.filter((c) => P(D.project).holon && c.col < 2);
  const say = (t) => btn('chip', [icon('board', 14), h('span', null, clip(t.t, 24))], () => (put(goalText(t)), $('textarea', box).focus()));
  return h(
    'div.it',
    null,
    h(
      'p.dim',
      null,
      D.id
        ? tr('What should it do? One sentence is enough to start.')
        : tr('{0} is at the door, waiting for you. Say the first thing and it sits down to work.', labelOf(D.family)),
    ),
    goals.length ? h('div.row', null, goals.slice(0, 4).map(say)) : null,
  );
}
export const goalText = (c) =>
  tr(
    'Please move goal {0} "{1}" forward. Check where things stand and what has been decided first, and write progress back when you are done.',
    c.id,
    c.t,
  );

function tail() {
  if (!D?.tailN) return;
  const a = agent();
  const out = [];
  const hs = !D.fresh && a ? running(a) : [];
  if (hs.length)
    out.push(
      h(
        'div.kids',
        null,
        hs.map((k) =>
          btn('', [icon('team', 16), h('b', null, clip(k.task || k.name || tr('Helpers'), 18)), h('span', null, k.act?.t || '')], () =>
            act.open('kid:' + a.id + '/' + k.id),
          ),
        ),
      ),
    );
  if (busy()) {
    if (D.live) out.push(h('div.md', null, md(D.live, openFile)));
    else if (D.think) out.push(h('div.think', null, icon('dots'), h('p', null, D.think.trim().split('\n').slice(-3).join(' '))));
    else if (!D.job.asks?.length && !D.talk.at(-1)?.acts.some((x) => x._on))
      out.push(h('div.think', null, icon('dots'), h('p', null, D.job.note?.t || tr('Thinking…'))));
  } else if (!D.fresh && D.job?.error) out.push(h('p.bad', null, D.job.error));
  const ch = !D.fresh && !busy() && a?.state === 'stopped' && !D.job?.error;
  if (ch) out.push(h('p.dim', null, tr('Stopped halfway. Say a word and it carries on.')));
  fill(D.tailN, ...out);
  D.tailN.hidden = !out.length;
  if (!D.stay) B.scrollTop = B.scrollHeight;
}
const openFile = run2((file, line) => post('open', { project: D.project, file, line }));
function run2(f) {
  return (...x) => f(...x).catch(oops);
}
function entry(e, live) {
  if (e.who === 'you') {
    const n = h('div.me', null, h('div.txt', null, clip(e.t, 4000)));
    if (e.images?.length) {
      const ps = h('div.pics');
      for (const f of e.images)
        picture('image', { path: f })
          .then((u) => ps.append(h('img', { src: u, alt: tr('Your picture') })))
          .catch(() => {});
      n.append(ps);
    }
    return n;
  }
  const n = h('div.it');
  if (e.t) n.append(h('div.md', null, md(e.t, openFile)));
  if (e.acts?.length) n.append(steps(e, live));
  return n;
}
function steps(e, live) {
  const L = e.acts;
  const ul = h('ul.steps');
  const all = opened.has(e.at + ':*');
  const from = all ? 0 : live ? Math.max(0, L.length - 4) : L.length > 3 ? L.length : 0;
  const redo = () => body();
  if (from || all) {
    const files = L.filter((a) => a.diff).length;
    const bad = L.filter((a) => a.err).length;
    ul.append(
      h(
        'li',
        null,
        btn(
          'fold',
          [
            icon(all ? 'down' : 'next', 15),
            (live && !all ? tr('{0} earlier {0|step|steps}', from) : tr('{0} {0|step|steps}', L.length)) +
              (files ? tr(', {0} {0|change|changes}', files) : '') +
              (bad ? tr(', {0} did not work', bad) : ''),
          ],
          () => {
            all ? opened.delete(e.at + ':*') : opened.add(e.at + ':*');
            redo();
          },
          { 'aria-expanded': all },
        ),
      ),
    );
  }
  L.slice(from).forEach((a, n) => {
    const k = e.at + ':' + (from + n);
    const can = a.cmd || a.out || a.diff || a.image;
    const on = opened.has(k) || (a.image && !opened.has('-' + k));
    const kids = [
      icon(WORK[a.k]?.[0] || 'dots', 16),
      h('span', null, a.t),
      a.err ? h('small', null, tr('did not work')) : a.diff ? h('small', null, count(a.diff)) : null,
    ];
    const cls = 'step' + (a.err ? ' err' : '') + (a._on || (live && from + n === L.length - 1 && !a.out && !a.diff) ? ' live' : '');
    const li = h(
      'li',
      null,
      can
        ? btn(
            cls,
            kids,
            () => (a.image ? (on ? opened.add('-' + k) : opened.delete('-' + k)) : opened.has(k) ? opened.delete(k) : opened.add(k), redo()),
            { 'aria-expanded': on },
          )
        : h('div', { class: cls }, kids),
    );
    if (on && can) {
      const m = h(
        'div.more1',
        null,
        a.cmd && a.cmd !== a.t ? h('pre.out', { tabindex: 0 }, '$ ' + a.cmd) : null,
        a.diff && diff(a.diff),
        a.out && h('pre.out', { tabindex: 0 }, a.out),
      );
      if (a.image)
        picture('image', { path: a.image })
          .then((u) => m.append(h('img.pic', { src: u, alt: a.t })))
          .catch(() => {});
      li.append(m);
    }
    ul.append(li);
  });
  return ul;
}
function count(d) {
  let a = 0;
  let b = 0;
  for (const l of d.split('\n')) l[0] === '+' ? a++ : l[0] === '-' ? b++ : 0;
  return `+${a} −${b}`;
}

// ---- It needs your decision
function asks() {
  const x = !D.fresh && D.job?.asks?.[0]; // The turn is over, but helpers in the background may still wait for approval
  const a = agent();
  const other = !x && !D.fresh && a?.state === 'ask' && a.ask;
  const sig = x ? x.id : other ? 'o' + a.ask.q : '';
  if (sig === Q.sig) return;
  Q.sig = sig;
  Q.replaceChildren();
  $('#dlg').classList.toggle('asking', !!sig);
  if (other)
    return Q.append(
      h(
        'div.askc',
        null,
        h('h3', null, a.ask.q),
        a.ask.options?.length ? h('p', null, a.ask.options.join(' / ')) : null,
        h('p.sm', null, tr('This conversation is open somewhere else. Answer it there.')),
        h(
          'div.row',
          null,
          lbtn(
            'open',
            tr('Answer there'),
            run(() => post('goto', { project: D.project, sid: D.sid })),
            'main row',
          ),
        ),
      ),
    );
  if (!x) return;
  const send = (choice, text, answers) =>
    run(async () => {
      await post('decide', { job: D.job.id, ask: x.id, choice, text, answers });
      play(choice === 'deny' ? 'close' : 'done');
      if (D?.id) ui.stage.emote(D.id, choice === 'deny' ? 'x' : 'check');
    })();
  const why = h('input.field', {
    placeholder: x.what === 'question' ? tr('Or just say what you think') : tr('If not, you can say why'),
    'aria-label': tr('Your comment'),
  });
  const card = h('div.askc', null, h('h3', null, x.title));
  if (x.what === 'question') {
    const ans = {};
    const qs = x.options || [];
    const one = qs.length === 1 && !qs[0].multi;
    qs.forEach((q) => {
      if (qs.length > 1) card.append(h('b', null, q.q));
      const L = h('div');
      for (const o of q.options)
        L.append(
          btn(
            'opt',
            [h('b', null, o.t), o.d && h('span', null, o.d)],
            (e) => {
              if (one) return send('allow', '', { [q.q]: o.t });
              const b = e.currentTarget;
              const on = b.getAttribute('aria-pressed') !== 'true';
              if (!q.multi) for (const s of L.children) s.setAttribute('aria-pressed', 'false');
              b.setAttribute('aria-pressed', String(on));
              const set = new Set(q.multi ? (ans[q.q] || '').split(', ').filter(Boolean) : []);
              on ? set.add(o.t) : set.delete(o.t);
              ans[q.q] = [...set].join(', ');
            },
            one ? {} : { 'aria-pressed': 'false' },
          ),
        );
      card.append(L);
    });
    const ok = () => {
      const t = why.value.trim();
      if (t) for (const q of qs) ans[q.q] ||= t;
      if (!t && !Object.values(ans).some(Boolean)) return toast(tr('Choose one, or write something.'));
      send('allow', t, ans);
    };
    why.onkeydown = (e) => e.key === 'Enter' && !e.isComposing && ok();
    card.append(
      why,
      h(
        'div.row',
        null,
        btn('main', tr('Send this'), ok),
        btn('soft', tr('Not now'), () => send('deny', why.value)),
      ),
    );
  } else {
    if (x.detail) card.append(x.what === 'plan' ? h('div.md', null, md(x.detail, openFile)) : h('div.cmd', { tabindex: 0 }, x.detail));
    if (x.diff) card.append(diff(x.diff, 200));
    why.onkeydown = (e) => e.key === 'Enter' && !e.isComposing && send('deny', why.value);
    card.append(
      h(
        'div.row',
        null,
        btn('main', x.what === 'plan' ? tr('Go ahead') : tr('Allow'), () => send('allow')),
        x.session && x.what !== 'plan' ? btn('soft', tr('Allow for this conversation'), () => send('session')) : null,
        btn('soft no', tr('No'), () => send('deny', why.value)),
        why,
      ),
    );
  }
  Q.append(card);
  play('knock');
}

// ---- Input
function settings() {
  const a = S.world.agents[D.family] || {};
  const j = !D.fresh && D.job;
  return {
    mode: D.mode || j?.mode || a.mode || 'edit',
    model: D.model ?? (j ? j.model : S.settings?.config.agents[D.family]?.model) ?? '',
    effort: D.effort ?? (j ? j.effort : S.settings?.config.agents[D.family]?.effort) ?? '',
  };
}
const models = () => (D.caps.models?.length ? D.caps.models : S.settings?.agents[D.family]?.models) || [];
const commands = () => (D.caps.commands?.length ? D.caps.commands : S.settings?.agents[D.family]?.commands) || [];
function foot() {
  const c = settings();
  const b = busy();
  const other = elsewhere();
  const can = D.job?.can || {};
  const sig = JSON.stringify([
    c,
    b,
    other,
    can.steer,
    D.images,
    D.when,
    D.job?.queue,
    D.fresh,
    D.id,
    !!(D.job?.on && agent() && running(agent()).length),
    models().length,
    S.world.upkeep?.[D.family]?.found,
  ]);
  if (sig === F.sig || F.typing) return; // No redraw while an input method is composing
  F.sig = sig;
  const old = $('textarea', F);
  const text = old ? old.value : D.draft;
  const focus = old && document.activeElement === old;
  const sel = old && [old.selectionStart, old.selectionEnd];
  if (other) {
    fill(
      F,
      h(
        'div.row',
        null,
        h('span.dim', { class: 'fill' }, tr('Busy in your editor or terminal. You can carry on here once this turn is done.')),
        lbtn(
          'open',
          tr('See it there'),
          run(() => post('goto', { project: D.project, sid: D.sid })),
        ),
      ),
    );
    D.draft = text;
    return;
  }
  const chips = h('div.chips');
  chips.append(
    btn(
      'chip' + (c.mode === 'auto' ? ' warn' : ''),
      [icon({ plan: 'eye', ask: 'hand', edit: 'edit', auto: 'play' }[c.mode], 14), h('span', null, MODES[c.mode][0])],
      (e) => pickMode(e.currentTarget),
    ),
  );
  const m = models().find((x) => x.id === c.model);
  if (models().length || c.model)
    chips.append(
      btn(
        'chip',
        [icon('brain', 14), h('span', null, (m?.label || c.model || tr('Default model')) + (c.effort ? ' · ' + (EFFORT[c.effort] || c.effort) : ''))],
        (e) => pickModel(e.currentTarget),
      ),
    );
  if (D.fresh && D.id) chips.append(btn('chip on', [icon('plus', 14), tr('New topic, fresh start')], () => talkTo(D.id)));
  if (b && can.steer)
    chips.append(
      btn(
        'chip',
        [icon(D.when === 'now' ? 'chat' : 'list', 14), D.when === 'now' ? tr('Cut in') : tr('Queue until it is done')],
        () => ((D.when = D.when === 'now' ? 'after' : 'now'), foot()),
      ),
    );
  (D.job?.queue || []).forEach((q) => chips.append(h('span.chip', { title: q }, icon('list', 14), h('span', null, tr('Queued: ') + clip(q, 20)))));
  D.images.forEach((x, i) =>
    chips.append(
      btn(
        'chip',
        [h('img', { src: x.url, alt: '' }), icon('x', 13)],
        () => {
          D.images.splice(i, 1);
          foot();
        },
        { 'aria-label': tr('Remove this picture') },
      ),
    ),
  );
  const name = agent()?.name || labelOf(D.family);
  const ta = h('textarea', {
    rows: 1,
    placeholder: b
      ? D.when === 'now' && can.steer
        ? tr('Cut in, {0} listens while it works', name)
        : tr('Written down until it is done')
      : tr('Tell {0}…', name),
    'aria-label': tr('Message'),
  });
  ta.value = text;
  ta.oninput = () => {
    D.draft = ta.value;
    slash(ta);
  };
  ta.onkeydown = (e) => {
    const list = $('.menu.sl');
    if (list && !e.isComposing && /^(ArrowDown|ArrowUp|Enter|Tab|Escape)$/.test(e.key)) {
      e.preventDefault();
      e.stopPropagation();
      const bs = [...list.children];
      const i = bs.findIndex((b) => b.classList.contains('at'));
      if (e.key === 'Escape') return list.remove();
      if (e.key[0] !== 'A') return bs[i]?.click();
      bs[i]?.classList.remove('at');
      const n = bs[(i + (e.key === 'ArrowDown' ? 1 : -1) + bs.length) % bs.length];
      n.classList.add('at');
      return n.scrollIntoView({ block: 'nearest' });
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
      e.preventDefault();
      send();
    }
  };
  ta.oncompositionstart = () => (F.typing = true);
  ta.oncompositionend = () => (F.typing = false);
  ta.onpaste = (e) => {
    const fs = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
    if (fs.length) {
      e.preventDefault();
      addImages(fs);
    }
  };
  const pick = h('input', {
    type: 'file',
    accept: 'image/png,image/jpeg,image/gif,image/webp',
    multiple: true,
    hidden: true,
    onchange: (e) => addImages([...e.target.files]),
  });
  fill(
    F,
    chips,
    h(
      'div.compose',
      null,
      ibtn('image', tr('Add a picture'), () => pick.click()),
      pick,
      ta,
      b || (D.job?.on && agent() && running(agent()).length)
        ? ibtn(
            'stop',
            tr('Make it stop'),
            run(() => {
              // Messages still in the queue go back to you
              const q = D.job.queue || [];
              if (q.length) {
                D.draft = [ta.value, ...q].filter(Boolean).join('\n');
                ta.value = D.draft;
              }
              return post('stop', { job: D.job.id });
            }),
          )
        : null,
      ibtn('send', tr('Send'), () => send(), 'go'),
    ),
  );
  if (focus) {
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(...sel);
  }
}
export const EFFORT = {
  none: tr('No thinking'),
  minimal: tr('Minimal'),
  low: tr('Quick'),
  medium: tr('Medium'),
  high: tr('Longer'),
  xhigh: tr('Deep'),
  max: tr('All the way'),
  ultra: tr('All the way'),
};
function pickMode(at) {
  const c = settings();
  menu(at, [
    tr('How far it may go on its own'),
    ...Object.entries(MODES).map(([k, [t, d]]) => ({ t, d, on: k === c.mode, f: () => tune({ mode: k }) })),
  ]);
}
function pickModel(at) {
  const c = settings();
  const M = models();
  const m = M.find((x) => x.id === c.model) || M[0];
  menu(at, [
    m?.efforts?.length ? tr('How long it thinks') : null,
    ...(m?.efforts || []).map((e) => ({ t: EFFORT[e] || e, on: e === c.effort, f: () => tune({ effort: e }) })),
    tr('Which model'),
    { t: tr('Default'), d: tr('Its own program decides'), on: !c.model, f: () => tune({ model: '' }) },
    ...M.map((x) => ({ t: x.label || x.id, d: clip(x.desc, 70), on: x.id === c.model, f: () => tune({ model: x.id, effort: '' }) })),
  ]);
}
function tune(x) {
  Object.assign(D, x);
  if (D.job && !D.fresh) {
    if (busy() && !x.mode) toast(tr('Noted. It switches after this turn.'));
    else post('tune', { job: D.job.id, ...x }).catch(oops);
  }
  foot();
}
async function addImages(files) {
  const d = D;
  for (const f of files.filter((f) => f.type.startsWith('image/')).slice(0, 6)) {
    try {
      const path = await upload(f);
      d.images.push({ path, url: URL.createObjectURL(f) });
    } catch (e) {
      oops(e);
    }
  }
  if (D === d) foot();
}
export const dropImages = (files) => D && addImages(files);
let slashAt = '';
function slash(ta) {
  const m = /^\/([\w:-]*)$/.exec(ta.value);
  const old = $('.menu.sl');
  old?.remove();
  if (!m || slashAt === ta.value) return;
  const L = commands()
    .filter((c) => c.name.toLowerCase().includes(m[1].toLowerCase()))
    .slice(0, 8);
  if (!L.length) return;
  const box2 = h('div.menu.sl');
  L.forEach((c, i) =>
    box2.append(
      btn(i ? '' : 'at', h('span', null, '/' + c.name, h('small', null, clip(c.desc, 80))), () => {
        ta.value = D.draft = slashAt = '/' + c.name + ' ';
        box2.remove();
        ta.focus();
      }),
    ),
  );
  document.body.append(box2);
  const r = ta.getBoundingClientRect();
  box2.style.left = r.left + 'px';
  box2.style.top = Math.max(10, r.top - box2.offsetHeight - 10) + 'px';
  ta.addEventListener('blur', () => setTimeout(() => box2.remove(), 200), { once: true });
}
async function send() {
  const ta = $('textarea', F);
  const text = ta.value.trim();
  if (!text && !D.images.length) return;
  $('.menu.sl')?.remove();
  const d = D;
  const c = settings();
  const images = d.images.map((x) => x.path);
  const body2 = {
    project: d.project,
    family: d.family,
    sid: d.fresh ? '' : d.sid,
    seat: d.seat,
    text,
    images,
    mode: c.mode,
    model: c.model,
    effort: c.effort,
    when: busy() ? d.when : 'now',
  };
  ta.value = d.draft = '';
  d.images = [];
  d.stay = false;
  S.drafts.delete(keyOf(d.project, d.id || d.family));
  const wasFresh = d.fresh;
  const mine = { who: 'you', t: text, at: Date.now() / 1000, acts: [], ...(images.length ? { images } : {}) };
  if (body2.when === 'now') {
    if (wasFresh) d.talk = [];
    d.talk.push(mine);
  }
  d.fresh = false;
  play('paper');
  act.said?.();
  if (d.id) ui.stage.give(d.id, '#f6b92f');
  try {
    const r = await post('say', body2);
    d.sid = r.sid;
    d.jobId = r.job;
    if (D === d) {
      d.job ||= { id: r.job, busy: true, asks: [], queue: [], can: {} };
      onState();
      draw();
    }
  } catch (e) {
    // Not sent: give the text back
    if (body2.when === 'now') d.talk.splice(d.talk.indexOf(mine), 1);
    d.fresh = wasFresh;
    d.draft = text;
    if (D === d) {
      F.sig = null;
      const t = $('textarea', F);
      if (t) t.value = text;
      draw();
    }
    oops(e);
  }
}
export const sinceText = (a) => ago(a.last, now());
box.addEventListener('dragover', (e) => (e.preventDefault(), box.classList.add('drop')));
box.addEventListener('dragleave', () => box.classList.remove('drop'));
box.addEventListener('drop', (e) => {
  e.preventDefault();
  box.classList.remove('drop');
  dropImages([...e.dataTransfer.files]);
});
box.addEventListener('transitionend', (e) => e.target === box && S.dlg && view());
