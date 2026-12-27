// Walk up to a thing and it opens here
import { tr } from '../i18n.js';
import { ago, btn, clip, clock, h, ibtn, lbtn, fill } from '../dom.js';
import { icon, WORK } from '../icons.js';
import { diff, md } from '../md.js';
import { get, picture, post } from '../net.js';
import { about, allWaits, colorOf, crew, labelOf, left, now, P, S, usable, waits, word } from '../state.js';
import { goalText, invite, talkTo } from './dialogue.js';
import { act, menu, oops, run, sheet, toast, ui } from './core.js';

const c = (f) => ({ style: { '--c': colorOf(f) } });
const openFile = (p) => (file, line) => post('open', { project: p.id, file, line }).catch(oops);
const head = (small, title) => h('header', null, small && h('small', null, small), h('h3', null, title));
export const S_ = {}; // What is open, so a refresh can draw it again

// ---- Whiteboard
export function board(at, id) {
  const p = P();
  const one = p.cards.find((x) => x.id === id);
  if (one) return card(at, p, one);
  const cols = p.holon ? [tr('To do'), tr('Working'), tr('Finished')] : [tr('Working'), tr('Stopped'), tr('Earlier')];
  const note = (x) =>
    btn(
      'note',
      [
        h('b', null, x.t),
        (x.next || x.now) && h('span', null, x.next ? tr('Next: ') + x.next : x.now),
        x.wait && h('em.pill', null, tr('Waiting for you')),
        x.stuck && h('em.pill', null, tr('Stuck')),
      ],
      () => act.open('board', x.id),
      c(x.f),
    );
  const add = h('input.field', {
    placeholder: tr('Write a new goal, press Enter to pin it up'),
    'aria-label': tr('New goal'),
    style: { 'min-width': '0', width: '100%' },
  });
  add.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.isComposing || !add.value.trim()) return;
    post('holon/goal', { project: p.id, title: add.value.trim() })
      .then(() => ((add.value = ''), toast(tr('Pinned to the board.'))))
      .catch(oops);
  };
  sheet(
    [
      head(p.name, tr('Board')),
      h(
        'div.cols',
        null,
        cols.map((t, i) =>
          h(
            'section',
            null,
            h('h4', null, t),
            p.holon && i === 0 ? h('div', { style: { 'margin-bottom': '9px' } }, add) : null,
            p.cards.filter((x) => x.col === i).map(note),
          ),
        ),
      ),
      p.holon
        ? null
        : h(
            'div.foot',
            null,
            h('p.dim', null, tr('This project has no shared goals and decisions yet, so the board shows recent conversations.')),
            lbtn('board', tr('Give it a real board'), () => setup(p), 'soft'),
          ),
    ],
    { cls: 'big', at, label: tr('Board') },
  );
}
async function setup(p) {
  const VERB = { create: tr('Create'), edit: tr('Edit'), run: tr('Run') };
  const { steps } = await get('holon/plan', { project: p.id, title: p.name }).catch((e) => (oops(e), {}));
  if (!steps) return;
  const go = run(async () => {
    await post('holon/init', { project: p.id, title: p.name });
    act.shut();
    toast(tr('The board is ready. Write down the first goal.'));
  });
  sheet(
    [
      head(p.name, tr('Give it a real board')),
      h('p', null, tr('Every agent looks at it before starting work and writes back when it is done. This is what will change:')),
      h(
        'ul.list',
        null,
        steps.map((x) =>
          h(
            'li',
            null,
            h('small.verb', null, VERB[x.what] || x.what),
            h('div.fill', null, h('b.path', null, x.where), x.why && h('small', null, x.why)),
          ),
        ),
      ),
      h('p.dim', null, tr('`holon remove` in a terminal takes it all out again. Your own text is never touched.')),
      h(
        'div.foot',
        null,
        btn('main', tr('Do it'), go),
        btn('soft', tr('Not this time'), () => act.shut()),
      ),
    ],
    { label: tr('Give it a real board') },
  );
}
function card(at, p, x) {
  sheet(
    [
      head(`${p.name}${p.holon ? ' · ' + x.id : ''} · ${x.who || ''} ${x.at ? tr('updated {0}', ago(x.at, now())) : ''}`, x.t),
      x.now && [h('h4', null, tr('Where things stand')), h('div.md', null, md(x.now, openFile(p)))],
      x.next && [h('h4', null, tr('Next step')), h('div.md', null, md(x.next, openFile(p)))],
      h(
        'div.foot',
        null,
        p.holon && x.col < 2 ? lbtn('send', tr('Hand to…'), (e) => dispatch(e.currentTarget, x), 'main row') : null,
        !p.holon ? lbtn('chat', tr('Open this conversation'), () => past(at, x.id), 'soft') : null,
        lbtn('back', tr('Back to the board'), () => act.open('board'), 'soft'),
      ),
    ],
    { cls: 'big', at, label: x.t },
  );
}
// Hand a card to someone
export function dispatch(at, x) {
  const p = P();
  const text = goalText(x);
  menu(at, [
    tr('Hand to'),
    ...p.agents
      .filter((a) => a.state !== 'limit')
      .map((a) => ({
        icon: 'user',
        t: a.name,
        d: a.state === 'rest' || a.state === 'done' ? tr('free, starts a new conversation') : word(a.state),
        f: () => hand(a, text),
      })),
    p.agents.length < p.seats && '-',
    ...(p.agents.length < p.seats
      ? usable().map(([f, a]) => ({
          icon: 'plus',
          t: tr('Bring in a new {0}', a.label),
          d: left(f) ? tr('Hours left: {0}', left(f)) : '',
          f: () => (act.shut(), invite(f, { text })),
        }))
      : []),
  ]);
}
export function hand(a, text) {
  act.shut();
  const idle = a.state === 'rest' || a.state === 'done' || a.state === 'stopped';
  ui.stage.give(a.id, '#f6b92f');
  talkTo(a.id, { text, fresh: idle });
}

// ---- Your door: things waiting for you
export function door(at, all, n = 0) {
  const list = all ? allWaits() : waits(P());
  if (!list.length)
    return sheet(
      [
        head(all ? tr('All projects') : P().name, tr('Nothing is waiting for you')),
        h('p.dim', null, tr('When someone needs you to decide, they hold up a sign at the door.')),
      ],
      {
        at,
        label: tr('What is waiting for you'),
      },
    );
  n = (n + list.length) % list.length;
  S_.n = n;
  const x = list[n];
  const p = x.p;
  const nav =
    list.length > 1
      ? h(
          'nav',
          null,
          ibtn('back', tr('Previous'), () => door(at, all, n - 1)),
          h('span', null, `${n + 1} / ${list.length}`),
          ibtn('next', tr('Next'), () => door(at, all, n + 1)),
        )
      : null;
  if (x.a)
    return sheet(
      [
        head(tr('{0} · {1} is asking you', p.name, x.a.name), x.a.ask.q),
        h(
          'div.foot',
          null,
          lbtn('chat', tr('Go and talk to it'), () => act.goto(p.id, 'agent:' + x.a.id), 'main row'),
          nav,
        ),
      ],
      { cls: 'ask', at, label: tr('What is waiting for you') },
    );
  const d = x.d;
  const brief = d.kind === 'brief';
  const note = h('textarea.field', {
    rows: 2,
    placeholder: brief ? tr('Your answer') : tr('Anything to add (optional)'),
    'aria-label': brief ? tr('Your answer') : tr('Note'),
  });
  const done = (msg) => (play2(), toast(msg), list.length > 1 ? setTimeout(() => S.key && door(at, all, n), 400) : act.shut());
  const settle = (yes) =>
    run(
      async () => (
        await post('holon/decide', { project: p.id, id: d.id, yes, note: note.value }),
        done(yes ? tr('Decided: {0}', clip(d.t, 24)) : tr('Turned down. Whoever proposed it will know.'))
      ),
    );
  sheet(
    [
      head(`${p.name} · ${d.who} ${ago(d.at, now())}${brief ? tr('Not sure, please decide') : tr('Proposal')} · ${d.id}`, d.t),
      d.body && h('div.md', null, md(d.body, openFile(p))),
      d.alt && [h('h4', null, brief ? tr('The options') : tr('Other options considered')), h('div.md', null, md(d.alt, openFile(p)))],
      d.why && [h('h4', null, brief ? tr('Its suggestion') : tr('Why')), h('div.md', null, md(d.why, openFile(p)))],
      h('div', { style: { 'margin-top': '16px' } }, note),
      brief
        ? h(
            'div.foot',
            null,
            btn(
              'main',
              tr('Answer this'),
              run(async () => {
                if (!note.value.trim()) return toast(tr('Write your answer first.'));
                await post('holon/answer', { project: p.id, id: d.id, text: note.value });
                done(tr('Answered.'));
              }),
            ),
            nav,
          )
        : h('div.foot', null, btn('main', tr('Agree, that is decided'), settle(true)), btn('soft no', tr('Disagree'), settle(false)), nav),
    ],
    { cls: 'ask', at, label: tr('What is waiting for you') },
  );
}
const play2 = () => ui.play('done');

// ---- Shelf: changes and recent files
export function rack(at, tab = S_.tab || 'diff') {
  S_.tab = tab;
  const p = P();
  const box = h('div');
  const tabs = h(
    'div.tabs',
    { role: 'tablist' },
    [
      ['diff', tr('Uncommitted changes')],
      ['files', tr('Recent files')],
    ].map(([k, t]) => btn('', t, () => rack(at, k), { role: 'tab', 'aria-selected': k === tab })),
  );
  sheet([head(p.name, tr('Results shelf')), tabs, box], { at, label: tr('Results shelf') });
  if (tab === 'files') {
    if (!p.rack.length) box.append(h('p.dim', null, tr('No files changed in the past week.')));
    else
      box.append(
        h(
          'ul.list',
          null,
          p.rack.map((r) =>
            h(
              'li',
              c(r.f || 'none'),
              h('i.sq'),
              btn(
                'fill',
                [
                  h('b', null, r.p.split('/').pop()),
                  h('small', null, [r.who, r.p.includes('/') ? r.p.slice(0, r.p.lastIndexOf('/')) : ''].filter(Boolean).join(' · ')),
                ],
                () => peek(at, r.p),
              ),
              h('time', null, ago(r.at, now())),
            ),
          ),
        ),
      );
    return;
  }
  box.append(h('p.dim', null, tr('Looking…')));
  get('changes', { project: p.id })
    .then((r) => {
      box.replaceChildren();
      if (!r.git)
        return box.append(
          h('p.dim', null, tr('This project does not use git, so changed lines cannot be shown.')),
          lbtn('list', tr('See recent files'), () => rack(at, 'files')),
        );
      if (!r.files.length) return box.append(h('p.dim', null, tr('No uncommitted changes{0}.', r.branch ? tr(' (on branch {0})', r.branch) : '')));
      box.append(
        h('p.dim', null, tr('{0}{1} {1|file|files}', r.branch ? tr('Branch {0}, ', r.branch) : '', r.files.length + (r.more || 0))),
        h(
          'ul.list',
          null,
          r.files.map((f) => {
            const li = h('li', { style: { 'flex-wrap': 'wrap' } });
            const more = h('div', { hidden: true, style: { width: '100%' } });
            const n = f.dir ? tr('New folder') : { new: tr('New'), del: tr('Deleted'), mod: tr('Changed') }[f.s];
            li.append(
              btn('fill', [h('b', null, f.p.replace(/\/$/, '').split('/').pop()), h('small', null, f.p)], () => {
                if (f.dir) return openFile(p)(f.p, 0);
                if (!f.diff && f.s !== 'del') return peek(at, f.p);
                if (!more.firstChild && f.diff) more.append(diff(f.diff));
                more.hidden = !more.hidden;
              }),
              h('span.sm', { class: f.s === 'del' ? 'bad' : '' }, n),
              f.s === 'del' ? null : ibtn('open', tr('Open in the editor'), () => openFile(p)(f.p, 0)),
              more,
            );
            return li;
          }),
        ),
      );
    })
    .catch((e) => fill(box, h('p.bad', null, e.message)));
}
function peek(at, path) {
  const p = P();
  const box = h('div', null, h('p.dim', null, tr('Opening…')));
  sheet(
    [
      head(p.name, path.split('/').pop()),
      box,
      h(
        'div.foot',
        null,
        lbtn('open', tr('Open in the editor'), () => openFile(p)(path, 0), 'main row'),
        lbtn('back', tr('Back to the shelf'), () => rack(at), 'soft'),
      ),
    ],
    { at, label: path },
  );
  if (/\.(png|jpe?g|gif|webp)$/i.test(path))
    picture('file', { project: p.id, path })
      .then((u) => fill(box, h('img.pic', { src: u, alt: path })))
      .catch((e) => fill(box, h('p.dim', null, e.message)));
  else
    get('file', { project: p.id, path })
      .then((r) =>
        fill(
          box,
          /\.md$/i.test(path)
            ? h('div.md', null, md(r.text.slice(0, 60000), openFile(p)))
            : h('pre.out', { tabindex: 0, style: { 'max-height': '56vh' } }, r.text),
        ),
      )
      .catch((e) => fill(box, h('p.dim', null, e.message)));
}

// ---- Round table, rules, filing cabinet, easel
export function table(at) {
  const p = P();
  const t = p.talks;
  if (!t.length)
    return sheet([head(p.name, tr('No discussions yet')), h('p.dim', null, tr('Notes from group discussions are spread out on this table.'))], {
      at,
    });
  const show = (i) =>
    sheet(
      [
        head(p.name, t[i].t),
        t.length > 1
          ? h(
              'div.row',
              { style: { 'margin-bottom': '14px' } },
              t.map((x, n) => btn('chip' + (n === i ? ' on' : ''), clip(x.t, 14), () => show(n))),
            )
          : null,
        t[i].msgs.map((m) =>
          h('div.said', c(m.f), h('b', null, m.who), ' ', h('span.sm', null, ago(m.at, now())), h('div.md', null, md(m.t, openFile(p)))),
        ),
      ],
      { at, label: tr('Discussion') },
    );
  show(0);
}
export function rules(at) {
  const p = P();
  sheet(
    [
      head(p.name, tr('Ask me first')),
      h('p.dim', null, tr('For any of these, everyone stops and waits for your OK.')),
      h(
        'ul.list',
        { style: { 'margin-top': '8px' } },
        p.rules.map((r) => h('li', null, h('b', { style: { 'font-weight': 550 } }, r))),
      ),
      p.decided.length
        ? h(
            'details',
            { style: { 'margin-top': '16px' } },
            h('summary', null, tr('{0} {0|decision|decisions} made', p.decided.length)),
            h(
              'ul.list',
              null,
              p.decided.map((d) => h('li', null, h('span.sm', null, d.id), h('span', null, d.t))),
            ),
          )
        : null,
      h(
        'div.foot',
        null,
        lbtn('edit', tr('Change the rules'), () => openFile(p)('.holon/boundaries.md', 0), 'soft'),
      ),
    ],
    { at, label: tr('Rules') },
  );
}
export function cabinet(at) {
  const p = P();
  const list = h('ul.list');
  const q = h('input.field', {
    placeholder: tr('Find an earlier conversation'),
    'aria-label': tr('Find an earlier conversation'),
    style: { width: '100%' },
  });
  sheet([head(p.name, tr('Filing cabinet')), q, list], { at, label: tr('Filing cabinet') });
  list.append(h('li', null, h('span.dim', null, tr('Looking through the cabinet…'))));
  get('archive', { project: p.id })
    .then((rows) => {
      const draw = () => {
        const k = q.value.trim().toLowerCase();
        const L = rows.filter((r) => !k || (r.title + r.said + r.label).toLowerCase().includes(k));
        fill(
          list,
          ...(L.length ? L : []).map((r) =>
            h(
              'li',
              c(r.family),
              h('i.sq'),
              btn('fill', [h('b', null, r.title), h('small', null, r.said || r.label)], () => past(at, r.sid)),
              h('time', null, ago(r.last, now())),
            ),
          ),
        );
        if (!L.length) list.append(h('li', null, h('span.dim', null, k ? tr('Nothing found.') : tr('The cabinet is still empty.'))));
      };
      q.oninput = draw;
      draw();
    })
    .catch((e) => fill(list, h('li', null, h('span.dim', null, e.message))));
}
function past(at, sid) {
  const p = P();
  const a = p.agents.find((x) => x.sid === sid);
  if (a) return talkTo(a.id);
  const box = h('div', null, h('p.dim', null, tr('Looking through the records…')));
  sheet(
    [
      head(p.name, tr('Earlier conversations')),
      box,
      h(
        'div.foot',
        null,
        lbtn(
          'open',
          tr('Carry on in the editor'),
          run(() => post('goto', { project: p.id, sid })),
          'main row',
        ),
        lbtn('back', tr('Back to the cabinet'), () => cabinet(at), 'soft'),
      ),
    ],
    { at },
  );
  get('talk', { project: p.id, sid })
    .then((r) => fill(box, ...transcript(r.talk, p)))
    .catch((e) => fill(box, h('p.dim', null, e.message)));
}
function transcript(talk, p) {
  if (!talk.length) return [h('p.dim', null, tr('This conversation is kept inside its own program and cannot be shown here.'))];
  return talk.map((e) =>
    e.who === 'you'
      ? h('div.me', { style: { 'margin-top': '14px' } }, h('div.txt', null, clip(e.t, 1500)))
      : h(
          'div.it',
          { style: { 'margin-top': '14px' } },
          e.t ? h('div.md', null, md(e.t, openFile(p))) : null,
          e.acts.length
            ? h(
                'ul.steps',
                null,
                e.acts
                  .slice(-12)
                  .map((a) => h('li', null, h('div.step' + (a.err ? '.err' : ''), null, icon(WORK[a.k]?.[0] || 'dots', 16), h('span', null, a.t)))),
              )
            : null,
        ),
  );
}
// A helper: what it was asked to do and how far it got
export function kid(at, key) {
  const p = P();
  const [boss, id] = key.split('/');
  const a = p.agents.find((x) => x.id === boss);
  const k = a?.helpers.find((x) => x.id === id);
  if (!k) return sheet([head(p.name, tr('It has handed in its work and left'))], { at });
  const box = h('div', null, h('p.dim', null, tr('Looking…')));
  const st = { run: tr('busy'), done: tr('finished'), fail: tr('did not finish'), gone: tr('left') }[k.state];
  sheet(
    [
      h(
        'header',
        c(a.family),
        h('small', null, tr("{0}'s helper · {1}{2}", a.name, st, k.steps ? tr(' · {0} {0|step|steps}', k.steps) : '')),
        h('h3', null, k.task || k.name || tr('Helpers')),
      ),
      k.task && k.name && h('p.dim', null, k.name),
      box,
      h(
        'div.foot',
        null,
        lbtn('chat', tr('Ask {0}', a.name), () => talkTo(a.id), 'soft'),
      ),
    ],
    { at, label: k.task || k.name || tr('Helpers') },
  );
  box.style.setProperty('--c', colorOf(a.family));
  get('helper', { project: p.id, sid: a.sid, id })
    .then((r) => fill(box, ...transcript(r.talk.slice(-10), p)))
    .catch((e) => fill(box, h('p.dim', null, e.message)));
}
export function easel(at) {
  const p = P();
  const x = ui.pictures?.[p.id];
  sheet(
    [
      head(p.name, tr('Easel')),
      x
        ? h('img.pic', { src: x.url, alt: tr('Recent pictures') })
        : h('p.dim', null, tr('Nobody has drawn anything here yet. Generated pictures hang on this easel.')),
    ],
    { at },
  );
}

// ---- Hours left
export function hours(at) {
  const rows = Object.entries(S.world.agents)
    .filter(([f, a]) => a.on && a.kind !== 'acp' && crew(f))
    .map(([f, a]) => {
      const x = crew(f);
      const bar = (t, w) =>
        w &&
        h(
          'div.bar',
          null,
          h('span', null, t),
          h('i', null, h('i', { style: { width: Math.round(w.left * 100) + '%' } })),
          h('span', null, tr('{0}% left', Math.round(w.left * 100))),
          h('time', null, w.reset ? tr('refills {0}', clock(w.reset)) : ''),
        );
      return h(
        'div.work',
        c(f),
        h(
          'div.wt',
          null,
          h('span.glass', null, h('i', { style: { height: Math.round((x.left ?? 0) * 100) + '%' } })),
          h('b', null, a.label),
          h('em', null, left(f) || tr('unknown')),
        ),
        bar(tr('This shift'), x.shift),
        bar(tr('This week'), x.week),
        x.tight != null
          ? h('p.bad', { style: { 'font-size': '14px', 'margin-top': '8px' } }, tr('At this pace, this shift runs out in {0}.', about(x.tight)))
          : null,
        x.by?.length
          ? h(
              'details',
              { style: { 'margin-top': '9px' } },
              h('summary.sm', null, tr('Where this week went')),
              h(
                'ul.list',
                null,
                x.by.map((b) => h('li', null, h('span', { class: 'fill' }, b.name), h('time', null, about(b.h)))),
              ),
            )
          : null,
      );
    });
  sheet(
    [
      head(null, tr('How long everyone can keep going')),
      rows.length ? rows : h('p.dim', null, tr('Not known yet. Hours left show up here once your agents are signed in.')),
      h(
        'p.dim',
        { style: { 'margin-top': '14px' } },
        tr('Hours are estimated from recent use, as a rough guide. Percentages come from each vendor.'),
      ),
    ],
    { at, label: tr('Hours') },
  );
}

// ---- An empty desk: bring someone in
export function seat(at, text = '') {
  const L = usable();
  if (!L.length)
    return sheet(
      [
        head(null, tr('Nobody can work yet')),
        h('p.dim', null, tr('Connect at least one agent in the settings.')),
        h(
          'div.foot',
          null,
          btn('main', tr('Open settings'), () => act.settings('agents')),
        ),
      ],
      { at },
    );
  sheet(
    [
      head(P().name, tr('Who should sit here?')),
      h(
        'ul.list',
        null,
        L.map(([f, a]) => {
          const x = crew(f);
          return h(
            'li',
            c(f),
            h('span.glass', null, h('i', { style: { height: Math.round((x?.left ?? 1) * 100) + '%' } })),
            btn(
              'fill',
              [h('b', null, a.label), h('small', null, left(f) ? tr('Hours left: {0}', left(f)) : tr('Hours left unknown'))],
              () => (act.shut(), invite(f, { text })),
            ),
            icon('next', 18),
          );
        }),
      ),
    ],
    { at, label: tr('Bring someone in') },
  );
}
